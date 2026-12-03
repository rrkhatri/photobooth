-- CreateTable
CREATE TABLE `Strip` (
    `id` VARCHAR(191) NOT NULL,
    `roomCode` VARCHAR(16) NOT NULL,
    `mode` VARCHAR(16) NOT NULL,
    `nameA` VARCHAR(48) NOT NULL,
    `nameB` VARCHAR(48) NULL,
    `caption` VARCHAR(120) NULL,
    `image` LONGTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Strip_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BoothSession` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(16) NOT NULL,
    `gapSeconds` INTEGER NOT NULL DEFAULT 5,
    `shotCount` INTEGER NOT NULL DEFAULT 4,
    `nameA` VARCHAR(48) NOT NULL,
    `photosA` LONGTEXT NOT NULL,
    `nameB` VARCHAR(48) NULL,
    `photosB` LONGTEXT NULL,
    `doneB` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `BoothSession_code_key`(`code`),
    INDEX `BoothSession_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

