<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>{{ config('app.name', 'Laravel') }}</title>
        @if (file_exists(public_path('build/manifest.json')) || file_exists(public_path('hot')))
            @vite(['resources/css/app.css', 'resources/js/app.js'])
        @endif
    </head>
    <body style="font-family: system-ui, sans-serif; background: #0b1120; color: #f1f5f9; padding: 3rem;">
        <main style="max-width: 720px; margin: 0 auto;">
            <h1 style="font-size: 2rem; font-weight: 700; margin-bottom: 0.5rem;">{{ config('app.name') }}</h1>
            <p style="color: #94a3b8; margin-bottom: 1.5rem;">
                Laravel {{ app()->version() }} · PHP {{ PHP_VERSION }} · Domaine : <code>localhost</code>
            </p>
            <div style="display: flex; gap: 1rem; flex-wrap: wrap;">
                <a href="/api/health" style="color: #38bdf8;">/api/health</a>
                <a href="/api/v1/info" style="color: #38bdf8;">/api/v1/info</a>
                <a href="/up" style="color: #38bdf8;">/up</a>
            </div>
        </main>
    </body>
</html>
