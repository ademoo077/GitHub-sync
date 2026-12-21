<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class AppHealthCommand extends Command
{
    protected $signature = 'app:health';

    protected $description = 'Vérifie l\'état de l\'application Laravel et la connexion base de données';

    public function handle(): int
    {
        $this->info('Service : '.config('app.name'));
        $this->info('Environnement : '.app()->environment());
        $this->info('Laravel : '.app()->version().' · PHP : '.PHP_VERSION);

        try {
            DB::connection()->getPdo();
            $this->info('Base de données : connectée');

            return self::SUCCESS;
        } catch (\Throwable $e) {
            $this->warn('Base de données : indisponible ('.$e->getMessage().')');

            return self::SUCCESS;
        }
    }
}
