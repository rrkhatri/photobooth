-- Photo shape (portrait | landscape | square): the creator picks it once and
-- both halves of the strip are captured in that shape. Existing rows default
-- to "landscape", which matches the 4:3 photos every session used before the
-- shape picker existed.
ALTER TABLE `BoothSession` ADD COLUMN `photoShape` VARCHAR(16) NOT NULL DEFAULT 'landscape';
