<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('moment_videos', function (Blueprint $table) {
            $table->boolean('titles')->default(false)->after('shuffle');
        });
    }

    public function down(): void
    {
        Schema::table('moment_videos', function (Blueprint $table) {
            $table->dropColumn('titles');
        });
    }
};
