import { redirect } from '@sveltejs/kit';
import { chartFilterPreview } from '../../../../../fixtures/legacy-preview';

export function load({ url }: { url: URL }): void {
  redirect(307, chartFilterPreview + url.search);
}
