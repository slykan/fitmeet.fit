<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('moment_videos', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained()->cascadeOnDelete();
            $table->string('format', 8);                 // 9x16 | 16x9
            $table->json('event_ids');
            $table->boolean('shuffle')->default(true);
            $table->string('status', 16)->default('queued'); // queued | rendering | ready | failed
            $table->unsignedTinyInteger('progress')->default(0);
            $table->string('path')->nullable();
            $table->string('key', 40);                   // za javni link za preuzimanje
            $table->decimal('duration', 7, 2)->nullable();
            $table->unsignedInteger('size')->nullable();
            $table->text('error')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('moment_videos');
    }
};
