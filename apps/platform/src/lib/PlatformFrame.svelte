<script lang="ts">
  import { usePlatformServices } from './integration/services';
  const services = usePlatformServices();
  const { resolve } = services.navigation;
  import { onMount, untrack } from 'svelte';

  const { children, path }: { children: import('svelte').Snippet; path: string } = $props();
  let work = $state(
    untrack((): ReturnType<typeof services.workSession.snapshot> =>
      services.workSession.snapshot(),
    ),
  );
  onMount((): (() => void) => {
    const stopWork = services.workSession.subscribe((value): void => {
      work = value;
    });
    return stopWork;
  });

  const NAV = [
    { href: '/create', label: '创作' },
    { href: '/manage', label: '页面管理' },
  ] as const;

  function isActive(href: string): boolean {
    const route = path;
    return route === href || (href !== '/create' && route.startsWith(`${href}/`));
  }
</script>

<div class="platform-app" data-testid="platform-app">
  <aside class="global-rail" data-testid="global-rail" aria-label="Platform 全局导航">
    <div
      class="brand"
      aria-label="MetricCanvas"
      title="MetricCanvas"
      data-contract-shell-label
      data-contract-critical
    >
      M
    </div>
    <nav aria-label="主导航">
      {#each NAV as item (item.href)}
        <a
          href={item.href === '/create' ? (work.currentUrl ?? resolve('/create')) : work.directory}
          class="nav-link"
          class:active={isActive(item.href)}
          aria-current={isActive(item.href) ? 'page' : undefined}
          aria-label={item.label}
          title={item.label}
          data-contract-shell-label
          data-contract-critical
        >
          {#if item.href === '/create'}
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect x="3.5" y="3.5" width="13" height="13" rx="2" />
              <path d="M7 8.5h6M7 11.5h4" />
            </svg>
          {:else}
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect x="4" y="4" width="5" height="5" rx="1" />
              <rect x="11" y="4" width="5" height="5" rx="1" />
              <rect x="4" y="11" width="5" height="5" rx="1" />
              <rect x="11" y="11" width="5" height="5" rx="1" />
            </svg>
          {/if}
          <span class="nav-label">{item.label}</span>
        </a>
      {/each}
    </nav>
  </aside>

  <main class="shell-main">{@render children()}</main>
</div>

<style>
  .platform-app,
  .platform-app :global(*),
  .platform-app :global(*::before),
  .platform-app :global(*::after) {
    box-sizing: border-box;
  }
  /* Platform 壳层 token：对齐 OpenTiny OS Theme 3.32.0，不覆盖统一运行时 --mc-*。 */
  .platform-app {
    --tv-color-text: #191919;
    --tv-color-text-secondary: #595959;
    --tv-color-text-weaken: #808080;
    --tv-color-text-disabled: #c2c2c2;
    --tv-color-text-inverse: #ffffff;
    --tv-color-icon: #808080;
    --tv-color-icon-hover: #191919;
    --tv-color-icon-control-active: #1476ff;
    --tv-color-bg: #f5f5f5;
    --tv-color-bg-3: #ffffff;
    --tv-color-bg-hover: #f5f5f5;
    --tv-color-bg-disabled: #f0f0f0;
    --tv-color-bg-active-control: #1476ff;
    --tv-color-bg-active-emphasize-light: #f0f7ff;
    --tv-color-border: #c2c2c2;
    --tv-color-border-active: #191919;
    --tv-color-border-disabled: #dbdbdb;
    --tv-color-border-divider: #f0f0f0;
    --tv-color-info-bg-light: #deecff;
    --tv-color-success-bg-light: #e6f2d5;
    --tv-color-success-icon: #5cb300;
    --tv-color-warn-bg-light: #ffebd1;
    --tv-color-warn-icon: #ff8800;
    --tv-color-error-bg-light: #fce3e1;
    --tv-color-error-icon: #f23030;
    --tv-border-radius-xs: 2px;
    --tv-border-radius-sm: 4px;
    --tv-border-radius-md: 6px;
    --tv-border-radius-lg: 8px;
    --tv-font-size-sm: 12px;
    --tv-font-size-default: 14px;
    --bg: #f5f5f5;
    --surface: #ffffff;
    --surface-subtle: #fafafa;
    --line: #f0f0f0;
    --line-soft: #f5f5f5;
    --border: #dbdbdb;
    --text: #191919;
    --muted: #595959;
    --faint: #808080;
    --accent: #191919;
    --accent-strong: #191919;
    --accent-soft: #f5f5f5;
    --info: #1476ff;
    --info-soft: #f0f7ff;
    --rail: #ffffff;
    --rail-hover: #f5f5f5;
    --rail-active: #f0f0f0;
    --rail-text: #595959;
    --rail-muted: #808080;
    --rail-line: #f0f0f0;
    --text-on-strong: #fff;
    --control-line: #c2c2c2;
    --warn-bg: #ffebd1;
    --warn-line: #fcd5a4;
    --warn-text: #a64d00;
    --ok: #5cb300;
    --down: #f23030;
    --down-strong: #bf0a1c;
    --shell-rail-w: 68px;
    --contextbar-h: 46px;
    --analysis-rail-w: 400px;
    --inspector-rail-w: 312px;
    /* 横向顶栏已收敛进竖向导航，工作台继续消费唯一满高 token。 */
    --topbar-h: 0px;
  }
  .platform-app {
    position: relative;
    isolation: isolate;
    container: platform / size;
    display: grid;
    grid-template-columns: var(--shell-rail-w) minmax(0, 1fr);
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    color: var(--text);
    background: var(--bg);
    text-align: left;
    font-family: Helvetica, Arial, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
    font-size: 14px;
    font-weight: 400;
    line-height: 1.5;
    letter-spacing: normal;
    -webkit-font-smoothing: antialiased;
  }
  .platform-app :global(button),
  .platform-app :global(input),
  .platform-app :global(textarea),
  .platform-app :global(select) {
    font-family: inherit;
  }
  .global-rail {
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    width: var(--shell-rail-w);
    color: var(--rail-text);
    background: var(--rail);
    border-right: 1px solid var(--rail-line);
  }
  .brand {
    display: grid;
    flex: none;
    place-items: center;
    height: var(--contextbar-h);
    color: var(--text);
    border-bottom: 1px solid var(--rail-line);
    font-size: 16px;
    font-weight: 750;
    text-decoration: none;
    letter-spacing: -0.03em;
  }
  nav {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 9px 6px;
  }
  .nav-link {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    width: 100%;
    min-height: 48px;
    padding: 6px 2px;
    color: var(--rail-muted);
    border-radius: var(--tv-border-radius-md, 6px);
    text-decoration: none;
    transition:
      color 0.15s ease,
      background 0.15s ease;
  }
  .nav-label {
    font-size: 11px;
    line-height: 1.2;
    text-align: center;
    white-space: nowrap;
  }
  .nav-link svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.45;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .nav-link:hover {
    color: var(--text);
    background: var(--rail-hover);
  }
  .nav-link.active {
    color: var(--text);
    background: var(--rail-active);
  }
  .nav-link:focus-visible {
    outline: 2px solid var(--info);
    outline-offset: -2px;
  }
  .shell-main {
    min-width: 0;
    min-height: 0;
    height: 100%;
    overflow: auto;
  }
</style>
