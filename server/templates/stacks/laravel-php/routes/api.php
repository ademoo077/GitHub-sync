<?php

use App\Http\Controllers\Api\AuditLogController;
use App\Http\Controllers\HealthController;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

Route::get('/health', HealthController::class);

Route::prefix('v1')->group(function (): void {
    Route::get('/info', function () {
        return response()->json([
            'service' => config('app.name'),
            'slug' => 'laravel-app',
            'domain' => 'localhost',
            'laravel' => app()->version(),
            'php' => PHP_VERSION,
            'environment' => app()->environment(),
        ]);
    });

    Route::get('/audit', [AuditLogController::class, 'index']);
    Route::post('/audit', [AuditLogController::class, 'store']);

    Route::middleware('auth:sanctum')->get('/user', function (Request $request) {
        return $request->user();
    });
});
