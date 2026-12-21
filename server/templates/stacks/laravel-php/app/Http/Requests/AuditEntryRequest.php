<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class AuditEntryRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'action' => ['required', 'string', 'max:120'],
            'context' => ['nullable', 'array'],
        ];
    }
}
