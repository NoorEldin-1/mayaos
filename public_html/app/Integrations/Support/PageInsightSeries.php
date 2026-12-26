<?php

namespace App\Integrations\Support;

/**
 * Normalizes a platform's page-insight response into the daily series shape
 * the Page Insights API returns. Shared by the Meta-family providers, which
 * all speak the same `data[].values[].{value,end_time}` dialect.
 */
final class PageInsightSeries
{
    public const METRICS = ['reach', 'impressions', 'engagement', 'profile_views'];

    /** @var array<string, array<string,int>> keyed by Y-m-d */
    private array $rows = [];

    /**
     * @param  array<int, array<string,mixed>>  $data   Meta's `data` array
     * @param  array<string,string>             $map    localKey => platform metric name
     */
    public static function fromMetaInsights(array $data, array $map): self
    {
        $series  = new self();
        $lookup  = array_flip($map); // platform metric name => localKey

        foreach ($data as $metric) {
            $localKey = $lookup[$metric['name'] ?? ''] ?? null;
            if ($localKey === null) {
                continue;
            }

            foreach (($metric['values'] ?? []) as $point) {
                $value = $point['value'] ?? null;

                // Breakdown metrics return a keyed array rather than a scalar;
                // those belong to the demographics view, not this series.
                if (! is_int($value) && ! is_float($value)) {
                    continue;
                }

                $endTime = $point['end_time'] ?? null;
                if (! is_string($endTime)) {
                    continue;
                }

                $series->add(substr($endTime, 0, 10), $localKey, (int) $value);
            }
        }

        return $series;
    }

    /**
     * Read a metric Meta returns as a single aggregate (`total_value`) rather
     * than a day-by-day series — Threads and several Instagram metrics do this.
     *
     * @param  array<int, array<string,mixed>>  $data
     */
    public static function metaTotalValue(array $data, string $name): int
    {
        foreach ($data as $metric) {
            if (($metric['name'] ?? null) !== $name) {
                continue;
            }

            $value = $metric['total_value']['value'] ?? null;
            if (is_int($value) || is_float($value)) {
                return (int) $value;
            }

            // Some metrics return the aggregate as a single-entry values array.
            $first = $metric['values'][0]['value'] ?? null;

            return is_int($first) || is_float($first) ? (int) $first : 0;
        }

        return 0;
    }

    /**
     * Sum a day-series metric across the whole window.
     *
     * @param  array<int, array<string,mixed>>  $data
     */
    public static function metaSum(array $data, string $name): int
    {
        $total = 0;

        foreach ($data as $metric) {
            if (($metric['name'] ?? null) !== $name) {
                continue;
            }

            foreach (($metric['values'] ?? []) as $point) {
                $value = $point['value'] ?? null;
                if (is_int($value) || is_float($value)) {
                    $total += (int) $value;
                }
            }
        }

        return $total;
    }

    /**
     * Day => value for a metric that reports a stock (follower count), where
     * summing would be meaningless.
     *
     * @param  array<int, array<string,mixed>>  $data
     * @return array<string,int>
     */
    public static function metaDailyValues(array $data, string $name): array
    {
        $byDay = [];

        foreach ($data as $metric) {
            if (($metric['name'] ?? null) !== $name) {
                continue;
            }

            foreach (($metric['values'] ?? []) as $point) {
                $value   = $point['value'] ?? null;
                $endTime = $point['end_time'] ?? null;

                if ((is_int($value) || is_float($value)) && is_string($endTime)) {
                    $byDay[substr($endTime, 0, 10)] = (int) $value;
                }
            }
        }

        return $byDay;
    }

    /**
     * Totals for a metric whose daily value is a keyed breakdown dict, e.g.
     * page_actions_post_reactions_total => ['like' => 21, 'love' => 3].
     *
     * @param  array<int, array<string,mixed>>  $data
     * @return array<string,int>
     */
    public static function metaBreakdownTotals(array $data, string $name): array
    {
        $totals = [];

        foreach ($data as $metric) {
            if (($metric['name'] ?? null) !== $name) {
                continue;
            }

            foreach (($metric['values'] ?? []) as $point) {
                if (! is_array($point['value'] ?? null)) {
                    continue;
                }

                foreach ($point['value'] as $key => $value) {
                    if (is_int($value) || is_float($value)) {
                        $totals[$key] = ($totals[$key] ?? 0) + (int) $value;
                    }
                }
            }
        }

        return $totals;
    }

    public function add(string $date, string $key, int $value): void
    {
        if (! isset($this->rows[$date])) {
            $this->rows[$date] = array_fill_keys(self::METRICS, 0);
        }

        $this->rows[$date][$key] = $value;
    }

    public function isEmpty(): bool
    {
        return $this->rows === [];
    }

    /**
     * @return array{totals: array<string,int>, daily: array<int, array<string,mixed>>}
     */
    public function toArray(int $followers = 0): array
    {
        ksort($this->rows);

        $daily  = [];
        $totals = array_fill_keys(self::METRICS, 0);

        foreach ($this->rows as $date => $metrics) {
            $daily[] = ['date' => $date] + $metrics;

            foreach (self::METRICS as $key) {
                $totals[$key] += $metrics[$key];
            }
        }

        // Followers is a stock, not a flow — it is the current value, never a
        // sum. The per-day history builds up from the nightly snapshot job.
        $totals['followers'] = $followers;

        return ['totals' => $totals, 'daily' => $daily];
    }
}
