<?php

namespace App\Services;

use App\Models\ServiceAuditLog;
use Illuminate\Database\Eloquent\Collection;

class AuditLogService
{
    /**
     * @return Collection<int, ServiceAuditLog>
     */
    public function latest(int $limit = 50): Collection
    {
        return ServiceAuditLog::query()
            ->latest()
            ->limit(max(1, min($limit, 200)))
            ->get();
    }

    /**
     * @param  array<string, mixed>|null  $context
     */
    public function record(string $action, ?string $actor = null, ?array $context = null): ServiceAuditLog
    {
        return ServiceAuditLog::query()->create([
            'action' => $action,
            'actor' => $actor,
            'context' => $context,
        ]);
    }
}
