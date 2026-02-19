-- Add Bitnob wallet fields to profiles (donors)
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bitnob_customer_id TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bitnob_wallet_id TEXT;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bitnob_wallet_address TEXT;

-- Add Bitnob wallet fields to schools
ALTER TABLE public.schools ADD COLUMN IF NOT EXISTS bitnob_wallet_id TEXT;
ALTER TABLE public.schools ADD COLUMN IF NOT EXISTS bitnob_wallet_address TEXT;

-- Add offramp fields to donations
ALTER TABLE public.donations ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT 'bitnob_wallet';
ALTER TABLE public.donations ADD COLUMN IF NOT EXISTS offramp_requested BOOLEAN DEFAULT false;
ALTER TABLE public.donations ADD COLUMN IF NOT EXISTS offramp_status TEXT;

-- Add index for wallet lookups
CREATE INDEX IF NOT EXISTS idx_profiles_bitnob_wallet ON public.profiles(bitnob_wallet_id);
CREATE INDEX IF NOT EXISTS idx_schools_bitnob_wallet ON public.schools(bitnob_wallet_id);
