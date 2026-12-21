<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AuditEntryRequest;
use App\Http\Resources\AuditLogResource;
use App\Services\AuditLogService;
use Illuminate\Http\JsonResponse;

class AuditLogController extends Controller
{
    public function __construct(
        private readonly AuditLogService $auditLogService
    ) {}

    public function index(): JsonResponse
    {
        $entries = $this->auditLogService->latest(50);

        return response()->json([
            'data' => AuditLogResource::collection($entries),
        ]);
    }

    public function store(AuditEntryRequest $request): JsonResponse
    {
        $validated = $request->validated();

        $entry = $this->auditLogService->record(
            action: $validated['action'],
            actor: $request->user()?->email,
            context: $validated['context'] ?? null,
        );

        return response()->json([
            'accepted' => true,
            'data' => new AuditLogResource($entry),
        ], 201);
    }
}
