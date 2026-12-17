<script lang="ts">
  import { page } from '$app/state';
  import PageViewer from '$lib/PageViewer.svelte';
</script>

<PageViewer pageId={page.params.pageId ?? ''} />
