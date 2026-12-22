import type { AssetRef, MutationOutcome } from '../page-assets/contract';

export interface ManagementRemoveDeps {
  remove: (asset: AssetRef) => Promise<MutationOutcome<void>>;
  forgetAsset: (asset: AssetRef) => Promise<void>;
  goToPage: (page: number) => Promise<void>;
  reload: () => Promise<void>;
}

export interface ManagementRemoveResult {
  ok: boolean;
  error: string;
}

export async function confirmRemoveManagedAsset(
  asset: AssetRef,
  context: { pageNo: number; currentPageCount: number },
  deps: ManagementRemoveDeps,
): Promise<ManagementRemoveResult> {
  const outcome = await deps.remove(asset);
  if (outcome.status !== 'confirmed') {
    return { ok: false, error: outcome.message };
  }
  await deps.forgetAsset(asset);
  if (context.currentPageCount <= 1 && context.pageNo > 1) {
    await deps.goToPage(context.pageNo - 1);
  } else {
    await deps.reload();
  }
  return { ok: true, error: '' };
}
