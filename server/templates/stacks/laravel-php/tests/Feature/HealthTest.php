<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class HealthTest extends TestCase
{
    use RefreshDatabase;

    public function test_health_endpoint_returns_ok(): void
    {
        $response = $this->getJson('/api/health');

        $response
            ->assertOk()
            ->assertJson([
                'status' => 'ok',
                'service' => 'laravel-app',
            ]);
    }

    public function test_audit_endpoint_validates_and_persists_entry(): void
    {
        $this->postJson('/api/v1/audit', [])
            ->assertUnprocessable();

        $this->postJson('/api/v1/audit', [
            'action' => 'deploy-check',
            'context' => ['source' => 'phpunit'],
        ])
            ->assertCreated()
            ->assertJson([
                'accepted' => true,
            ]);

        $this->assertDatabaseHas('service_audit_logs', [
            'action' => 'deploy-check',
        ]);
    }
}
