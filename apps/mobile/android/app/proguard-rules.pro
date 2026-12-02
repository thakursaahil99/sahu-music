# The ads SDK brings WorkManager 2.7 / Room 2.2, whose own shrinker rules keep the generated
# database classes but not their no-argument constructors. R8 (full mode) then removes them, and
# the release app crashes at start-up with
# "Failed to create an instance of androidx.work.impl.WorkDatabase". Keep them.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
