<script lang="ts">
  import { page } from '$app/state';
  import PageViewer from '$lib/PageViewer.svelte';
  import { compatPageRepository } from '$lib/services';
</script>

<PageViewer pageId={page.params.pageId!} repository={compatPageRepository} routeBase="/compat" />
