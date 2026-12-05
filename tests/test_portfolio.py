import copy
import importlib.util
import json
import math
import statistics
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

PATH = Path(__file__).resolve().parents[1] / 'scripts' / 'update_portfolio.py'
spec = importlib.util.spec_from_file_location('qt_updater', PATH)
qt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qt)


def business_days(start, end):
    out, cur = [], date.fromisoformat(start)
    while cur <= date.fromisoformat(end):
        if cur.weekday() < 5:
            out.append(cur.isoformat())
        cur += timedelta(days=1)
    return out


class PortfolioTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.full_config = qt.load_config()
        # Legacy tests exercise the Round 1 period on its own; the real two-period file is tested separately.
        cls.config = copy.deepcopy(cls.full_config)
        cls.config['periods'] = cls.config['periods'][:1]

    def p1(self, config=None):
        return (config or self.config)['periods'][0]

    def make_bars(self, days=('2026-10-16', '2026-10-19', '2026-10-20'), growth=0.01, config=None):
        out = {}
        for x in self.p1(config)['positions']:
            base = float(x['official_reference_close'])
            out[x['ticker']] = {day: {'close': base * (1 + growth * i), 'dividend': 0, 'split': 0}
                                for i, day in enumerate(days)}
        return out

    # ---------------------------------------------------------------- NAV
    def test_opening_reconciles(self):
        p = self.p1()
        base = sum(qt.money(x['official_basis_usd']) for x in p['positions']) + qt.money(p['cash_usd'])
        self.assertEqual(base, qt.money(100000000))

    def test_only_observations_from_oct19(self):
        pts = qt.construct_series(self.config, self.make_bars(), today=date(2026, 10, 21))
        self.assertEqual([x['date'] for x in pts], ['2026-10-19', '2026-10-20'])
        self.assertAlmostEqual(pts[0]['return_pct'], .999989, places=4)

    def test_dividend_is_counted_once(self):
        bars = self.make_bars()
        base = float(self.p1()['positions'][0]['official_reference_close'])
        bars['IVV']['2026-10-20']['close'] = base * 1.02 - 1.00
        bars['IVV']['2026-10-20']['dividend'] = 1.0
        pts = qt.construct_series(self.config, bars, today=date(2026, 10, 21))
        self.assertAlmostEqual(pts[-1]['nav_usd'], 102000000 - 1134.93 * .02, delta=1)

    def test_missing_ticker_fails(self):
        bars = self.make_bars()
        del bars['GLD']['2026-10-20']
        with self.assertRaisesRegex(ValueError, 'Incomplete date'):
            qt.construct_series(self.config, bars, today=date(2026, 10, 21))

    def test_split_requires_manual_review(self):
        bars = self.make_bars()
        bars['IVV']['2026-10-20']['split'] = 2.0
        with self.assertRaisesRegex(ValueError, 'split'):
            qt.construct_series(self.config, bars, today=date(2026, 10, 21))

    def test_spurious_vendor_base_level_fails(self):
        bars = self.make_bars()
        bars['IVV']['2026-10-16']['close'] *= 1.15
        with self.assertRaisesRegex(ValueError, 'differs >5%'):
            qt.construct_series(self.config, bars, today=date(2026, 10, 21))

    def test_retroactive_material_revision_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            fn = Path(tmp) / 'history.json'
            fn.write_text(json.dumps({'status': 'validated_eod', 'series': [{'date': '2026-10-19', 'nav_usd': 101000000}]}))
            with self.assertRaisesRegex(ValueError, 'revised >10 bps'):
                qt.validate_history([{'date': '2026-10-19', 'nav_usd': 102000000}], fn)

    def test_stale_series_fails_while_active(self):
        with self.assertRaisesRegex(ValueError, 'Stale'):
            qt.construct_series(self.config, self.make_bars(), today=date(2026, 10, 30))

    def test_frozen_after_valid_until_is_not_stale(self):
        days = business_days('2026-10-16', '2026-11-06')
        bars = self.make_bars(days, growth=0.0005)
        pts = qt.construct_series(self.config, bars, today=date(2026, 11, 20))
        self.assertEqual(pts[-1]['date'], '2026-11-06')
        self.assertEqual(qt.holdings_status(self.config, date(2026, 11, 20)), 'frozen_awaiting_next_period')

    def test_bars_after_valid_until_are_ignored(self):
        days = business_days('2026-10-16', '2026-11-13')
        pts = qt.construct_series(self.config, self.make_bars(days, growth=0.0005), today=date(2026, 11, 16))
        self.assertEqual(pts[-1]['date'], '2026-11-06')

    def test_chain_linking_second_period(self):
        cfg = copy.deepcopy(self.config)
        p2 = {'label': 'Round 2', 'reference_date': '2026-11-06', 'valid_until': '2026-11-27',
              'cash_usd': 0.0,
              'positions': [{'ticker': 'AAA', 'shares': 1000, 'official_basis_usd': 50000.0,
                             'official_reference_close': 50.0}]}
        cfg['periods'].append(p2)
        days1 = business_days('2026-10-16', '2026-11-06')
        bars = self.make_bars(days1, growth=0.0)  # flat round 1: NAV stays 100m
        bars['AAA'] = {'2026-11-06': {'close': 50.0, 'dividend': 0, 'split': 0},
                       '2026-11-09': {'close': 55.0, 'dividend': 0, 'split': 0}}
        pts = qt.construct_series(cfg, bars, today=date(2026, 11, 10))
        self.assertEqual(pts[-1]['date'], '2026-11-09')
        self.assertEqual(pts[-1]['period'], 'Round 2')
        self.assertAlmostEqual(pts[-1]['nav_usd'], 110000000, delta=0.01)
        self.assertAlmostEqual(pts[-1]['daily_return_pct'], 10 - 1e-9, places=5)

    # ---------------------------------------------------------------- risk-free and metrics
    def test_fred_parsing_skips_holidays(self):
        rows = qt.parse_fred_csv('observation_date,DGS1MO\n2026-10-15,4.10\n2026-10-16,.\n2026-10-19,4.12\n')
        self.assertEqual(rows, [('2026-10-15', 4.10), ('2026-10-19', 4.12)])

    def test_rf_uses_previous_close_over_252(self):
        rates = [('2026-10-15', 3.65), ('2026-10-16', 3.78), ('2026-10-19', 9.99)]
        rf = qt.rf_for_interval(rates, '2026-10-16', '2026-10-19', 7)
        self.assertAlmostEqual(rf, 0.0378 / 252, places=12)

    def test_rf_stale_fails(self):
        with self.assertRaisesRegex(ValueError, 'stale'):
            qt.rf_for_interval([('2026-10-01', 4.0)], '2026-10-16', '2026-10-19', 7)

    def test_metrics_match_independent_computation(self):
        days = business_days('2026-10-16', '2026-10-30')
        bars = self.make_bars(days, growth=0.0)
        moves = [0.004, -0.002, 0.003, -0.001, 0.002, 0.001, -0.003, 0.0025, 0.0005, -0.0015]
        for x in self.p1()['positions']:
            level = float(x['official_reference_close'])
            for day, mv in zip(days[1:], moves):
                level *= 1 + mv
                bars[x['ticker']][day]['close'] = level
        pts = qt.construct_series(self.config, bars, today=date(2026, 10, 31))
        rates = [(day, 3.80) for day in business_days('2026-10-01', '2026-10-30')]
        qt.attach_risk_free(self.config, pts, rates)
        s = qt.window_stats(self.config, pts, '2026-10-16', pts[-1]['date'])

        # independent recomputation from NAV levels
        navs = [100000000.0] + [p['nav_usd'] for p in pts]
        r = [navs[i] / navs[i - 1] - 1 for i in range(1, len(navs))]
        dates = ['2026-10-16'] + [p['date'] for p in pts]
        rf = [0.038 / 252] * len(r)
        sd = statistics.stdev(r)
        self.assertEqual(s['n_returns'], 10)
        self.assertAlmostEqual(s['volatility_pct'], sd * math.sqrt(252) * 100, places=3)
        self.assertAlmostEqual(s['sharpe'], (statistics.fmean(r) - statistics.fmean(rf)) / sd * math.sqrt(252), places=3)
        self.assertAlmostEqual(s['return_pct'], (navs[-1] / navs[0] - 1) * 100, places=3)

    def test_risk_measures_hidden_below_min_obs(self):
        pts = qt.construct_series(self.config, self.make_bars(), today=date(2026, 10, 21))
        qt.attach_risk_free(self.config, pts, [('2026-10-16', 4.0), ('2026-10-19', 4.0)])
        s = qt.window_stats(self.config, pts, '2026-10-16', pts[-1]['date'])
        self.assertIsNone(s['volatility_pct'])
        self.assertIsNone(s['sharpe'])
        self.assertIsNotNone(s['return_pct'])

    def test_milestone_final_only_after_date_and_with_coverage(self):
        days = business_days('2026-10-16', '2026-11-06')
        pts = qt.construct_series(self.config, self.make_bars(days, growth=0.0005), today=date(2026, 11, 9))
        qt.attach_risk_free(self.config, pts, [(day, 4.0) for day in business_days('2026-10-01', '2026-11-06')])
        m = {x['key']: x for x in qt.build_metrics(self.config, pts, date(2026, 11, 9))['milestones']}
        self.assertEqual(m['first_round']['status'], 'final')
        self.assertEqual(m['first_round']['as_of_close'], '2026-11-06')
        self.assertEqual(m['first_round']['start_close'], '2026-10-16')
        self.assertEqual(m['second_round']['status'], 'pending')  # series frozen at 6 Nov
        m_early = {x['key']: x for x in qt.build_metrics(self.config, pts[:5], date(2026, 10, 26))['milestones']}
        self.assertEqual(m_early['first_round']['status'], 'pending')

    def test_second_round_is_measured_on_its_own_period(self):
        cfg = copy.deepcopy(self.config)
        cfg['periods'].append({'label': 'Round 2', 'reference_date': '2026-11-06', 'valid_until': '2026-11-27',
                               'cash_usd': 0.0, 'positions': [{'ticker': 'AAA', 'shares': 1000,
                                                               'official_basis_usd': 50000.0, 'official_reference_close': 50.0}]})
        days1 = business_days('2026-10-16', '2026-11-06')
        days2 = business_days('2026-11-06', '2026-11-27')
        bars = self.make_bars(days1, growth=0.001)          # round 1 rises about 1.5%
        level, bars['AAA'] = 50.0, {}
        for i, day in enumerate(days2):
            level = 50.0 if i == 0 else level * (1.002 if i % 2 else 0.999)
            bars['AAA'][day] = {'close': level, 'dividend': 0, 'split': 0}
        pts = qt.construct_series(cfg, bars, today=date(2026, 11, 30))
        qt.attach_risk_free(cfg, pts, [(day, 4.0) for day in business_days('2026-10-01', '2026-11-27')])
        m = {x['key']: x for x in qt.build_metrics(cfg, pts, date(2026, 11, 30))['milestones']}
        r2 = m['second_round']
        self.assertEqual(r2['status'], 'final')
        self.assertEqual((r2['start_close'], r2['as_of_close']), ('2026-11-06', '2026-11-27'))
        self.assertAlmostEqual(r2['return_pct'], (level / 50.0 - 1) * 100, places=3)   # not cumulative from 16 Oct
        self.assertEqual(r2['n_returns'], len(days2) - 1)
        nav6 = [p for p in pts if p['date'] == '2026-11-06'][0]['nav_usd']
        self.assertAlmostEqual(m['first_round']['return_pct'], (nav6 / 1e8 - 1) * 100, places=3)
        self.assertEqual(m['whole_challenge']['status'], 'pending')

    def test_non_contiguous_period_rejected(self):
        cfg = copy.deepcopy(self.config)
        cfg['periods'].append({'label': 'R2', 'reference_date': '2026-11-09', 'valid_until': '2026-11-27',
                               'cash_usd': 0, 'positions': [{'ticker': 'AAA', 'shares': 1,
                                                             'official_basis_usd': 10, 'official_reference_close': 10}]})
        with tempfile.TemporaryDirectory() as tmp:
            fn = Path(tmp) / 'c.json'
            fn.write_text(json.dumps(cfg))
            with self.assertRaisesRegex(ValueError, 'contiguous'):
                qt.load_config(fn)


    # ---------------------------------------------------------------- Round 2 holdings and network retries
    def test_round2_period_reconciles_to_official_nav(self):
        p2 = self.full_config['periods'][1]
        self.assertEqual((p2['reference_date'], p2['valid_until']), ('2026-11-06', '2026-11-27'))
        total = sum(qt.money(x['official_basis_usd']) for x in p2['positions']) + qt.money(p2['cash_usd'])
        self.assertAlmostEqual(float(total), 98000724.83, delta=0.05)
        self.assertEqual(len(p2['positions']), 12)

    def test_real_two_period_config_chains_and_is_active(self):
        # Round 1 + Round 2 only, as they stood on 10 Nov (later periods are tested separately).
        cfg = copy.deepcopy(self.full_config)
        cfg['periods'] = cfg['periods'][:2]
        days1 = business_days('2026-10-16', '2026-11-06')
        bars = self.make_bars(days1, growth=0.0)
        for x in cfg['periods'][1]['positions']:
            tk, ref = x['ticker'], float(x['official_reference_close'])
            series = bars.setdefault(tk, {})
            series['2026-11-06'] = {'close': ref, 'dividend': 0, 'split': 0}
            series['2026-11-09'] = {'close': ref * 1.01, 'dividend': 0, 'split': 0}
        for tk in bars:
            bars[tk].setdefault('2026-11-09', {'close': bars[tk]['2026-11-06']['close'], 'dividend': 0, 'split': 0})
        pts = qt.construct_series(cfg, bars, today=date(2026, 11, 10))
        self.assertEqual(qt.holdings_status(cfg, date(2026, 11, 10)), 'active')
        self.assertEqual(pts[-1]['period'], 'Round 2')
        self.assertEqual(pts[-1]['date'], '2026-11-09')
        self.assertGreater(pts[-1]['daily_return_pct'], 0.9)

    # ---------------------------------------------------------------- Round 3 holdings
    def test_round3_period_reconciles_to_official_nav(self):
        p3 = self.full_config['periods'][2]
        self.assertEqual((p3['reference_date'], p3['valid_until']), ('2026-11-27', '2026-12-27'))
        total = sum(qt.money(x['official_basis_usd']) for x in p3['positions']) + qt.money(p3['cash_usd'])
        self.assertAlmostEqual(float(total), 95429545.13, delta=0.01)
        self.assertEqual(len(p3['positions']), 35)
        sleeves = [x['sleeve'] for x in p3['positions']]
        self.assertEqual((sleeves.count('ETF'), sleeves.count('Discretionary'), sleeves.count('Quantitative')), (9, 3, 23))

    def test_real_three_period_config_chains_without_revising_history(self):
        cfg = self.full_config
        p2, p3 = cfg['periods'][1], cfg['periods'][2]
        bars = self.make_bars(business_days('2026-10-16', '2026-11-06'), growth=0.0)
        for x in p2['positions']:
            series = bars.setdefault(x['ticker'], {})
            for day in business_days('2026-11-06', '2026-11-27'):
                series[day] = {'close': float(x['official_reference_close']), 'dividend': 0, 'split': 0}
        for tk in bars:  # Round 1 ETFs priced flat through Round 2
            for day in business_days('2026-11-06', '2026-11-27'):
                bars[tk].setdefault(day, {'close': bars[tk]['2026-11-06']['close'], 'dividend': 0, 'split': 0})
        for x in p3['positions']:  # one close per ticker on 27 Nov: the Round 3 reference close
            bars.setdefault(x['ticker'], {})['2026-11-27'] = {'close': float(x['official_reference_close']), 'dividend': 0, 'split': 0}
        two = copy.deepcopy(cfg)
        two['periods'] = two['periods'][:2]
        before = qt.construct_series(two, copy.deepcopy(bars), today=date(2026, 11, 28))
        for x in p3['positions']:
            ref = float(x['official_reference_close'])
            bars[x['ticker']]['2026-11-30'] = {'close': ref * 1.01, 'dividend': 0, 'split': 0}
        for tk in bars:
            bars[tk].setdefault('2026-11-30', {'close': bars[tk]['2026-11-27']['close'], 'dividend': 0, 'split': 0})
        pts = qt.construct_series(cfg, bars, today=date(2026, 12, 1))
        self.assertEqual(qt.holdings_status(cfg, date(2026, 12, 1)), 'active')
        self.assertEqual(pts[-1]['period'], 'Round 3')
        self.assertEqual(pts[-1]['date'], '2026-11-30')
        old = {p['date']: p['nav_usd'] for p in before}
        for p in pts[:-1]:
            self.assertEqual(p['nav_usd'], old[p['date']])  # Round 3 weights never touch earlier periods

    def test_fractional_shares_are_accepted(self):
        cfg = copy.deepcopy(self.full_config)
        cfg['periods'][1]['positions'][4]['shares'] = 94170.738
        with tempfile.TemporaryDirectory() as tmp:
            fn = Path(tmp) / 'c.json'
            fn.write_text(json.dumps(cfg))
            qt.load_config(fn)
        cfg['periods'][1]['positions'][4]['shares'] = -1
        with tempfile.TemporaryDirectory() as tmp:
            fn = Path(tmp) / 'c.json'
            fn.write_text(json.dumps(cfg))
            with self.assertRaisesRegex(ValueError, 'positive number'):
                qt.load_config(fn)

    def test_fetch_text_retries_timeouts_then_succeeds(self):
        import urllib.request
        calls = {'n': 0}

        class Resp:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): return b'ok'

        def fake(req, timeout):
            calls['n'] += 1
            if calls['n'] < 3:
                raise TimeoutError('The read operation timed out')
            return Resp()

        original = urllib.request.urlopen
        urllib.request.urlopen = fake
        try:
            waits = []
            self.assertEqual(qt.fetch_text('https://x.test', sleep=waits.append), 'ok')
        finally:
            urllib.request.urlopen = original
        self.assertEqual(calls['n'], 3)
        self.assertEqual(waits, [5, 15])

    def test_fetch_text_fails_closed_after_last_attempt_and_skips_client_errors(self):
        import urllib.error
        import urllib.request
        original = urllib.request.urlopen
        try:
            urllib.request.urlopen = lambda req, timeout: (_ for _ in ()).throw(TimeoutError('t'))
            with self.assertRaisesRegex(RuntimeError, 'after 3 attempts'):
                qt.fetch_text('https://x.test', attempts=3, sleep=lambda s: None)
            n = {'c': 0}

            def not_found(req, timeout):
                n['c'] += 1
                raise urllib.error.HTTPError('https://x.test', 404, 'nf', {}, None)
            urllib.request.urlopen = not_found
            with self.assertRaises(urllib.error.HTTPError):
                qt.fetch_text('https://x.test', sleep=lambda s: None)
            self.assertEqual(n['c'], 1)
        finally:
            urllib.request.urlopen = original


    def test_treasury_csv_parsing_picks_one_month_column(self):
        text = ('"Date","1 Mo","1.5 Mo","2 Mo","3 Mo"\n'
                '"11/09/2026","4.04","4.13","4.19","4.24"\n'
                '"11/06/2026","4.01","4.10","4.15","4.20"\n'
                '"11/05/2026","","4.10","4.15","4.20"\n')
        self.assertEqual(qt.parse_treasury_csv(text), [('2026-11-06', 4.01), ('2026-11-09', 4.04)])
        with self.assertRaisesRegex(ValueError, 'Unexpected Treasury CSV header'):
            qt.parse_treasury_csv('"Date","3 Mo"\n"11/09/2026","4.24"\n')

    def test_risk_free_falls_back_to_treasury_when_fred_fails(self):
        original = qt.fetch_text
        calls = []

        def fake(url, **kw):
            calls.append(url)
            if 'fred.stlouisfed.org' in url:
                raise RuntimeError('FRED down')
            return '"Date","1 Mo"\n"11/06/2026","4.01"\n"11/09/2026","4.04"\n'
        qt.fetch_text = fake
        try:
            rows = qt.download_risk_free(self.full_config, '2026-11-09')
        finally:
            qt.fetch_text = original
        self.assertEqual(rows, [('2026-11-06', 4.01), ('2026-11-09', 4.04)])
        self.assertTrue(any('treasury.gov' in u for u in calls))

    def test_risk_free_fails_closed_when_both_sources_fail(self):
        original = qt.fetch_text

        def boom(url, **kw):
            raise RuntimeError('down')
        qt.fetch_text = boom
        try:
            with self.assertRaises(RuntimeError):
                qt.download_risk_free(self.full_config, '2026-11-09')
        finally:
            qt.fetch_text = original


if __name__ == '__main__':
    unittest.main()
