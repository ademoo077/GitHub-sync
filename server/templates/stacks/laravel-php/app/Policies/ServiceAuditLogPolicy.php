<?php

namespace App\Policies;

use App\Models\ServiceAuditLog;
use App\Models\User;

class ServiceAuditLogPolicy
{
    public function viewAny(?User $user): bool
    {
        return true;
    }

    public function view(?User $user, ServiceAuditLog $log): bool
    {
        return true;
    }

    public function create(?User $user): bool
    {
        return true;
    }

    public function delete(User $user, ServiceAuditLog $log): bool
    {
        return false;
    }
}
