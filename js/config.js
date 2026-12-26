// Selah sync lives in AJ's hq-aj Supabase project as an Edge Function + private storage bucket.
const params = new URLSearchParams(location.search);
// ?test=1 is for automated checks only: fake chord audio instead of the mic, and a separate test sync space.
export const TEST = params.get('test') === '1';
export const SYNC_URL = 'https://vixnqsnafiwlhqwtohoc.supabase.co/functions/v1/' + (TEST ? 'selah-sync-test' : 'selah-sync');
export const APP_VERSION = '1.1.0';
