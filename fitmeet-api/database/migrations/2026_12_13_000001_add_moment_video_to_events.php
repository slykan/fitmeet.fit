<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->string('moment_video_path')->nullable()->after('moment_cover_y');
            $table->string('moment_video_poster_path')->nullable()->after('moment_video_path');
            $table->string('moment_video_raw_path')->nullable()->after('moment_video_poster_path');
            $table->string('moment_video_status', 20)->nullable()->after('moment_video_raw_path'); // processing | ready | failed
            $table->decimal('moment_video_duration', 6, 2)->nullable()->after('moment_video_status');
        });
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->dropColumn(['moment_video_path', 'moment_video_poster_path', 'moment_video_raw_path', 'moment_video_status', 'moment_video_duration']);
        });
    }
};
