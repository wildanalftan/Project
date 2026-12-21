<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\ReportService;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class DashboardController extends Controller
{
    public function __construct(private ReportService $report) {}

    /**
     * GET /api/dashboard
     */
    public function index(Request $request): JsonResponse
    {
        $period = $request->query('period', 'today');
        $data   = $this->report->getDashboardData($period);
        return response()->json(['data' => $data]);
    }

    /**
     * GET /api/hpp
     */
    public function hpp(Request $request): JsonResponse
    {
        $from = $request->query('from')
            ? Carbon::parse($request->query('from'))->startOfDay()
            : Carbon::today()->startOfDay();
        $to   = $request->query('to')
            ? Carbon::parse($request->query('to'))->endOfDay()
            : Carbon::today()->endOfDay();

        $data = $this->report->getHppSummary($from, $to);
        return response()->json(['data' => $data]);
    }

    /**
     * GET /api/reports/profit-loss
     */
    public function profitLoss(Request $request): JsonResponse
    {
        [$year, $month] = $this->validatedPeriod($request);

        $data  = $this->report->getProfitLoss($year, $month);
        return response()->json(['data' => $data]);
    }

    /**
     * GET /api/reports/profit-loss/export
     */
    public function exportProfitLoss(Request $request)
    {
        [$year, $month] = $this->validatedPeriod($request);
        $format = $request->query('format', 'csv');

        $data     = $this->report->getProfitLoss($year, $month);
        $filename = sprintf('laporan-laba-rugi-%d-%02d', $year, $month);

        if ($format === 'pdf') {
            return $this->exportPdf($data, $filename);
        }

        return $this->exportCsv($data, $filename);
    }

    /**
     * POST /api/reports/expenses
     */
    public function storeExpense(Request $request): JsonResponse
    {
        $data = $request->validate([
            'period'   => 'required|date',
            'category' => 'required|string|max:100',
            'amount'   => 'required|integer|min:1',
            'note'     => 'nullable|string|max:255',
        ]);

        $expense = \App\Models\OperatingExpense::create([
            'period'   => Carbon::parse($data['period'])->startOfMonth()->toDateString(),
            'category' => $data['category'],
            'amount'   => $data['amount'],
            'note'     => $data['note'] ?? null,
        ]);

        return response()->json(['data' => $expense], 201);
    }

    /**
     * PUT /api/reports/expenses/{expense}
     */
    public function updateExpense(Request $request, \App\Models\OperatingExpense $expense): JsonResponse
    {
        $data = $request->validate([
            'period'   => 'sometimes|date',
            'category' => 'sometimes|string|max:100',
            'amount'   => 'sometimes|integer|min:1',
            'note'     => 'nullable|string|max:255',
        ]);
        if (isset($data['period'])) {
            $data['period'] = Carbon::parse($data['period'])->startOfMonth()->toDateString();
        }
        $expense->update($data);
        \Illuminate\Support\Facades\Log::info('Beban operasional diubah', ['id' => $expense->id, 'by' => $request->user()->id, 'data' => $data]);
        return response()->json(['data' => $expense->fresh()]);
    }

    /**
     * DELETE /api/reports/expenses/{expense}
     */
    public function destroyExpense(Request $request, \App\Models\OperatingExpense $expense): JsonResponse
    {
        \Illuminate\Support\Facades\Log::info('Beban operasional dihapus', ['expense' => $expense->toArray(), 'by' => $request->user()->id]);
        $expense->delete();
        return response()->json(['message' => 'Beban operasional dihapus.']);
    }

    // ─── Private helpers ──────────────────────────────────────────────────────

    private function validatedPeriod(Request $request): array
    {
        $v = $request->validate([
            'year'  => 'sometimes|integer|min:2000|max:2100',
            'month' => 'sometimes|integer|min:1|max:12',
        ]);
        return [(int) ($v['year'] ?? now()->year), (int) ($v['month'] ?? now()->month)];
    }

    private function exportCsv(array $data, string $filename)
    {
        $headers = [
            'Content-Type'        => 'text/csv; charset=UTF-8',
            'Content-Disposition' => "attachment; filename={$filename}.csv",
        ];

        $callback = function () use ($data) {
            $handle = fopen('php://output', 'w');
            fputs($handle, "\xEF\xBB\xBF");
            fputcsv($handle, ['Keterangan', 'Jumlah (Rp)']);

            fputcsv($handle, ['LAPORAN LABA RUGI - ' . strtoupper($data['label']), '']);
            fputcsv($handle, ['Omzet (tanpa pajak)', $data['revenue']]);
            fputcsv($handle, ['Total HPP', -$data['total_cogs']]);
            fputcsv($handle, ['Laba Kotor', $data['gross_profit']]);
            fputcsv($handle, ['Margin Kotor', $data['gross_margin'] . '%']);
            fputcsv($handle, ['', '']);
            fputcsv($handle, ['BEBAN OPERASIONAL', '']);

            foreach ($data['expenses'] as $exp) {
                fputcsv($handle, [$exp['category'], -$exp['amount']]);
            }

            fputcsv($handle, ['Total Beban', -$data['total_expenses']]);
            fputcsv($handle, ['', '']);
            fputcsv($handle, ['Laba Bersih', $data['net_profit']]);
            fputcsv($handle, ['Margin Bersih', $data['net_margin'] . '%']);
            fputcsv($handle, ['Nilai Aset Persediaan', $data['inventory_value']]);
            fputcsv($handle, ['Pajak dipungut (titipan, tidak termasuk omzet)', $data['total_tax']]);

            fclose($handle);
        };

        return response()->stream($callback, 200, $headers);
    }

    /**
     * Generate a clean, valid PDF 1.4 document using standard Helvetica/Courier fonts
     * without requiring external PDF extensions.
     */
    private function exportPdf(array $data, string $filename)
    {
        $fmtRp = fn(int $val): string => ($val < 0 ? '-Rp ' : 'Rp ') . number_format(abs($val), 0, ',', '.');

        $lines = [
            ['title' => true, 'text' => 'KOPI HARI INI - LAPORAN LABA RUGI'],
            ['title' => false, 'text' => 'Periode: ' . strtoupper((string) ($data['label'] ?? $data['period']))],
            ['title' => false, 'text' => str_repeat('-', 72)],
            ['title' => false, 'text' => sprintf('%-42s %28s', 'Omzet (tanpa pajak)', $fmtRp((int) $data['revenue']))],
            ['title' => false, 'text' => sprintf('%-42s %28s', 'Total HPP', '(' . $fmtRp((int) $data['total_cogs']) . ')')],
            ['title' => true,  'text' => sprintf('%-42s %28s', 'Laba Kotor (' . $data['gross_margin'] . '%)', $fmtRp((int) $data['gross_profit']))],
            ['title' => false, 'text' => str_repeat('-', 72)],
            ['title' => true,  'text' => 'BEBAN OPERASIONAL'],
        ];

        foreach ($data['expenses'] as $exp) {
            $lines[] = [
                'title' => false,
                'text'  => sprintf('  %-40s %28s', substr((string) $exp['category'], 0, 38), '(' . $fmtRp((int) $exp['amount']) . ')'),
            ];
        }

        $lines[] = ['title' => false, 'text' => sprintf('%-42s %28s', 'Total Beban Operasional', '(' . $fmtRp((int) $data['total_expenses']) . ')')];
        $lines[] = ['title' => false, 'text' => str_repeat('=', 72)];
        $lines[] = ['title' => true,  'text' => sprintf('%-42s %28s', 'Laba Bersih (' . $data['net_margin'] . '%)', $fmtRp((int) $data['net_profit']))];
        $lines[] = ['title' => false, 'text' => ''];
        $lines[] = ['title' => false, 'text' => sprintf('%-42s %28s', 'Nilai Aset Persediaan', $fmtRp((int) $data['inventory_value']))];
        $lines[] = ['title' => false, 'text' => sprintf('%-42s %28s', 'Pajak dipungut (titipan)', $fmtRp((int) $data['total_tax']))];
        $lines[] = ['title' => false, 'text' => 'Dicetak pada: ' . now()->format('d/m/Y H:i') . ' WIB'];

        $stream = '';
        $y = 780;
        foreach ($lines as $line) {
            $font = $line['title'] ? '/F2' : '/F1';
            $size = $line['title'] ? 11 : 10;
            $latin = @iconv('UTF-8', 'ISO-8859-1//TRANSLIT', $line['text']) ?: $line['text'];
            $escaped = str_replace(['\\', '(', ')'], ['\\\\', '\\(', '\\)'], $latin);
            $stream .= sprintf("BT %s %d Tf 1 0 0 1 48 %d Tm (%s) Tj ET\n", $font, $size, $y, $escaped);
            $y -= 18;
            if ($y < 50) {
                break;
            }
        }

        $objects = [];
        $objects[] = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
        $objects[] = "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n";
        $objects[] = "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>\nendobj\n";
        $objects[] = "4 0 obj\n<< /Length " . strlen($stream) . " >>\nstream\n" . $stream . "endstream\nendobj\n";
        $objects[] = "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n";
        $objects[] = "6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n";

        $pdf = "%PDF-1.4\n";
        $offsets = [0];
        foreach ($objects as $obj) {
            $offsets[] = strlen($pdf);
            $pdf .= $obj;
        }
        $xrefPos = strlen($pdf);
        $pdf .= "xref\n0 " . (count($objects) + 1) . "\n";
        $pdf .= "0000000000 65535 f \n";
        for ($i = 1; $i <= count($objects); $i++) {
            $pdf .= sprintf("%010d 00000 n \n", $offsets[$i]);
        }
        $pdf .= "trailer\n<< /Size " . (count($objects) + 1) . " /Root 1 0 R >>\nstartxref\n{$xrefPos}\n%%EOF";

        return response($pdf, 200, [
            'Content-Type'           => 'application/pdf',
            'Content-Disposition'    => "attachment; filename=\"{$filename}.pdf\"",
            'Content-Length'         => (string) strlen($pdf),
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
