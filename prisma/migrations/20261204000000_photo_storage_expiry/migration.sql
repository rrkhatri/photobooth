-- Photo storage + automatic expiration (non-destructive).
--
-- Adds:
--   * Photo table        — photo metadata only (storage backend, relative
--                          path / object key, mime, size, expiry, soft delete)
--   * CleanupLock table  — single-row mutex for the background cleanup job
--   * BoothSession readiness (readyA/readyB) and expiry (expiresAt,
--                          hardExpiresAt) columns
--   * Legacy inline image columns (BoothSession.photosA/photosB,
--                          Strip.image) become nullable — new writes store
--                          NULL; run scripts/migrate-inline-photos.ts to move
--                          legacy rows onto file storage.

-- CreateTable
CREATE TABLE `Photo` (
    `id` VARCHAR(191) NOT NULL,
    `sessionId` VARCHAR(191) NULL,
    `stripId` VARCHAR(191) NULL,
    `kind` VARCHAR(16) NOT NULL,
    `side` VARCHAR(1) NULL,
    `position` INTEGER NOT NULL DEFAULT 0,
    `storage` VARCHAR(16) NOT NULL,
    `path` VARCHAR(512) NOT NULL,
    `mimeType` VARCHAR(32) NOT NULL,
    `byteSize` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NULL,
    `deletedAt` DATETIME(3) NULL,
    `cleanupAttempts` INTEGER NOT NULL DEFAULT 0,

    INDEX `Photo_sessionId_idx`(`sessionId`),
    UNIQUE INDEX `Photo_stripId_key`(`stripId`),
    INDEX `Photo_deletedAt_expiresAt_idx`(`deletedAt`, `expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CleanupLock` (
    `id` INTEGER NOT NULL,
    `lockedAt` DATETIME(3) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Seed the single mutex row.
INSERT INTO `CleanupLock` (`id`, `lockedAt`) VALUES (1, NULL);

-- AlterTable: session readiness + expiry columns.
ALTER TABLE `BoothSession`
    ADD COLUMN `readyA` DATETIME(3) NULL,
    ADD COLUMN `readyB` DATETIME(3) NULL,
    ADD COLUMN `expiresAt` DATETIME(3) NULL,
    ADD COLUMN `hardExpiresAt` DATETIME(3) NULL;

-- Backfill the hard expiry for existing sessions (default max lifetime 24h —
-- matches SESSION_MAX_LIFETIME_HOURS unless the operator overrides it; rows
-- migrated this way keep their photos available for one more day at most).
UPDATE `BoothSession`
SET `hardExpiresAt` = DATE_ADD(`createdAt`, INTERVAL 24 HOUR)
WHERE `hardExpiresAt` IS NULL;

ALTER TABLE `BoothSession`
    MODIFY `hardExpiresAt` DATETIME(3) NOT NULL;

ALTER TABLE `BoothSession`
    ADD INDEX `BoothSession_expiresAt_idx`(`expiresAt`);

ALTER TABLE `BoothSession`
    ADD INDEX `BoothSession_hardExpiresAt_idx`(`hardExpiresAt`);

-- AlterTable: legacy inline image columns become optional (deprecated).
ALTER TABLE `BoothSession`
    MODIFY `photosA` LONGTEXT NULL,
    MODIFY `photosB` LONGTEXT NULL;

ALTER TABLE `Strip`
    MODIFY `image` LONGTEXT NULL;

-- AddForeignKey
ALTER TABLE `Photo` ADD CONSTRAINT `Photo_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `BoothSession`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Photo` ADD CONSTRAINT `Photo_stripId_fkey` FOREIGN KEY (`stripId`) REFERENCES `Strip`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
