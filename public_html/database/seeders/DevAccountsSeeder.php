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
use RuntimeException;

/**
 * One account per access level, for a local copy only.
 * The password comes from DEV_ACCOUNTS_PASSWORD in the local .env.
 *
 *   php artisan db:seed --class=DevAccountsSeeder
 */
class DevAccountsSeeder extends Seeder
{
    public function run(): void
    {
        if (! app()->environment('local', 'testing')) {
            throw new RuntimeException('DevAccountsSeeder runs on a local copy only.');
        }

        $password = (string) env('DEV_ACCOUNTS_PASSWORD');
        if (strlen($password) < 12) {
            throw new RuntimeException('Set DEV_ACCOUNTS_PASSWORD (12+ characters) in .env first.');
        }

        DB::transaction(function () use ($password) {
            $org = Organization::firstOrCreate(
                ['name' => 'Dev Workspace'],
                ['subscription_tier' => SubscriptionTier::PRO]
            );

            // email => [name, platform admin, role in the workspace]
            $accounts = [
                'platform@mayaos.test' => ['Platform Admin', true, Role::SUPERADMIN],
                'owner@mayaos.test'    => ['Workspace Owner', false, Role::SUPERADMIN],
                'admin@mayaos.test'    => ['Workspace Admin', false, Role::ADMIN],
                'user@mayaos.test'     => ['Workspace User', false, Role::USER],
            ];

            foreach ($accounts as $email => [$name, $platformAdmin, $role]) {
                $user = User::updateOrCreate(['email' => $email], [
                    'name'              => $name,
                    'password'          => Hash::make($password),
                    'email_verified_at' => now(),
                    'isSuperAdmin'      => $platformAdmin,
                    'timezone'          => 'Africa/Cairo',
                ]);

                UserOrganization::updateOrCreate(
                    ['user_id' => $user->id, 'organization_id' => $org->id],
                    ['role' => $role, 'disabled' => false]
                );
            }
        });
    }
}
