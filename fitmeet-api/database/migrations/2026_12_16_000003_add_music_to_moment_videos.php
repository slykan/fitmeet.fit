<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('moment_videos', function (Blueprint $table) {
            // slug iz App\Services\MomentsVideo\Glazba::PJESME ili 'none'
            $table->string('music', 32)->default('good-days')->after('titles');
        });
    }

    public function down(): void
    {
        Schema::table('moment_videos', function (Blueprint $table) {
            $table->dropColumn('music');
        });
    }
};
