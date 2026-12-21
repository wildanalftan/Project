<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Menolak semua permintaan dari akun yang sudah dinonaktifkan,
 * walaupun tokennya masih tersimpan di perangkat.
 */
class EnsureUserIsActive
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if ($user && !$user->is_active) {
            $user->currentAccessToken()?->delete();
            return response()->json(['message' => 'Akun Anda tidak aktif. Hubungi admin.'], 401);
        }

        return $next($request);
    }
}
