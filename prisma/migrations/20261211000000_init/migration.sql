-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable users
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "name" TEXT,
    "phone_number" TEXT NOT NULL,
    "password_hash" TEXT,
    "password_set_at" TIMESTAMP(3),
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_number_key" ON "users"("phone_number");

-- CHECK constraint: phone numbers must be the 11-digit local Iranian format.
ALTER TABLE "users" ADD CONSTRAINT "users_phone_number_check"
    CHECK (phone_number ~ '^09[0-9]{9}$');

-- CreateTable auth_events
CREATE TABLE "auth_events" (
    "id" TEXT NOT NULL,
    "user_id" INTEGER,
    "phone_mask" TEXT,
    "type" TEXT NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "auth_events_type_created_at_idx" ON "auth_events"("type", "created_at");

-- AddForeignKey
ALTER TABLE "auth_events" ADD CONSTRAINT "auth_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;