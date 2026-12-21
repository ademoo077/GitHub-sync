<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class ServiceAuditLog extends Model
{
    protected $table = 'service_audit_logs';

    /**
     * @var list<string>
     */
    protected $fillable = [
        'action',
        'actor',
        'context',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'context' => 'array',
        ];
    }
}
