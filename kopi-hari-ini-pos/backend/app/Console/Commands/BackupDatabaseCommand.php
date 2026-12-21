<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\File;

class BackupDatabaseCommand extends Command
{
    protected $signature = 'backup:db';

    protected $description = 'Backup MySQL database to storage/backups and keep the latest 7 copies';

    public function handle(): int
    {
        $connection = config('database.default');
        if ($connection !== 'mysql') {
            $this->error('Perintah backup:db hanya mendukung koneksi MySQL.');
            return self::FAILURE;
        }

        $cfg = config('database.connections.mysql');
        $backupDir = storage_path('backups');
        File::ensureDirectoryExists($backupDir);

        $filename = 'kopihariini-' . now()->format('Ymd-His') . '.sql';
        $targetPath = $backupDir . DIRECTORY_SEPARATOR . $filename;

        $host = $cfg['host'] ?? '127.0.0.1';
        $port = $cfg['port'] ?? 3306;
        $db   = $cfg['database'];
        $user = $cfg['username'];
        $pass = $cfg['password'] ?? '';

        $envPass = $pass !== '' ? ['MYSQL_PWD' => $pass] : [];
        $cmd = sprintf(
            'mysqldump --single-transaction --routines --triggers -h %s -P %s -u %s %s > %s',
            escapeshellarg((string) $host),
            escapeshellarg((string) $port),
            escapeshellarg((string) $user),
            escapeshellarg((string) $db),
            escapeshellarg($targetPath)
        );

        $process = proc_open($cmd, [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, array_merge($_ENV, $envPass));
        if (!is_resource($process)) {
            $this->error('Gagal menjalankan mysqldump.');
            return self::FAILURE;
        }

        $stderr = stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        $exitCode = proc_close($process);

        if ($exitCode !== 0 || !file_exists($targetPath) || filesize($targetPath) === 0) {
            if (file_exists($targetPath)) {
                @unlink($targetPath);
            }
            $this->error('Backup gagal: ' . trim($stderr));
            return self::FAILURE;
        }

        // Keep only the 7 newest backups
        $files = collect(File::files($backupDir))
            ->filter(fn($f) => $f->getExtension() === 'sql')
            ->sortByDesc(fn($f) => $f->getMTime())
            ->values();

        foreach ($files->slice(7) as $old) {
            File::delete($old->getPathname());
        }

        $this->info("Backup tersimpan: {$targetPath}");
        return self::SUCCESS;
    }
}
