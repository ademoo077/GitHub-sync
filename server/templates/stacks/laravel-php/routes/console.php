<?php

use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('app:status', function () {
    $this->info('Laravel — Laravel '.app()->version().' (PHP '.PHP_VERSION.') opérationnel');
})->purpose('Afficher le statut du service');
