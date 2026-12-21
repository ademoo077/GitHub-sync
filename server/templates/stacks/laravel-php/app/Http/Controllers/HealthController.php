<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

class HealthController extends Controller
{
    public function __invoke(): JsonResponse
    {
        $dbStatus = 'unknown';
        try {
            DB::connection()->getPdo();
            $dbStatus = 'connected';
        } catch (\Throwable) {
            $dbStatus = 'unavailable';
        }

        return response()->json([
            'status' => 'ok',
            'service' => 'laravel-app',
            'framework' => 'Laravel '.app()->version(),
            'php' => PHP_VERSION,
            'database' => $dbStatus,
        ]);
    }
}
