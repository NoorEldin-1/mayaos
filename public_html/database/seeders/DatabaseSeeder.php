<?php

namespace Database\Seeders;

use App\Enums\Role;
use App\Enums\SubscriptionTier;
use App\Models\Organization;
use App\Models\User;
use App\Models\UserOrganization;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        DB::transaction(function () {
            $user = User::updateOrCreate(
                ['email' => 'admin@kha-marketing.maya-os.com'],
                [
                    'name'         => 'Admin',
                    'password'     => Hash::make('password'),
                    'isSuperAdmin' => true,
                    'timezone'     => 'UTC',
                ]
            );

            $org = Organization::firstOrCreate(
                ['name' => "Admin's Workspace"],
                ['subscription_tier' => SubscriptionTier::PRO]
            );

            UserOrganization::updateOrCreate(
                [
                    'user_id'         => $user->id,
                    'organization_id' => $org->id,
                ],
                ['role' => Role::SUPERADMIN]
            );

            $this->command->info('');
            $this->command->info('  ✓ Test account ready');
            $this->command->info('     email:    admin@kha-marketing.maya-os.com');
            $this->command->info('     password: password');
            $this->command->info('');
        });
    }
}
