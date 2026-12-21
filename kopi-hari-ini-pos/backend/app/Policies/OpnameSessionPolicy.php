<?php

namespace App\Policies;

use App\Models\OpnameSession;
use App\Models\User;

class OpnameSessionPolicy
{
    public function viewAny(User $user): bool
    {
        return $user->role === 'admin';
    }

    public function create(User $user): bool
    {
        return $user->role === 'admin';
    }

    public function update(User $user, OpnameSession $session): bool
    {
        return $user->role === 'admin' && !$session->isLocked();
    }
}
