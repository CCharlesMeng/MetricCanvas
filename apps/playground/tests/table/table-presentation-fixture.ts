import { readFileSync } from 'node:fs';
import { requireFixture } from '../fixture-values';

interface PresentationSection {
  id: string;
  components: Array<{
    id: string;
    props?: { series?: Array<{ value?: number; unit?: string }> };
  }>;
}

/** Each test module owns its copy of the shared table example. */
export function readTablePresentation(): {
  id: string;
  section: (id: string) => PresentationSection;
} {
  const fixture: { id: string; sections: PresentationSection[] } = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/capabilities/table/table-presentation-and-columns.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  return {
    id: fixture.id,
    section(id): PresentationSection {
      return requireFixture(
        fixture.sections.find((section): boolean => section.id === id),
        `表格分区 ${id}`,
      );
    },
  };
}
