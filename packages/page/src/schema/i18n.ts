import { z } from 'zod';

/** BCP-47 语种编码，例如 zh-CN、en-US、zh-Hans-CN。 */
export const localeCodePattern = '^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\\d{3}))?$';

export const localeCodeZ = z
  .string()
  .regex(new RegExp(localeCodePattern))
  .meta({
    id: 'localeCode',
    description: 'BCP-47 语种编码，例如 zh-CN、en-US',
  });

export const pageLocaleBundleZ = z
  .object({
    messages: z
      .record(z.string().min(1), z.string().min(1))
      .optional()
      .meta({
        description: '按源文本精确映射的目标语种译文；动态 parts 文本按 {0} 槽位模板映射',
      }),
    overrides: z
      .record(z.string().min(1).max(256), z.string().min(1))
      .optional()
      .meta({
        description: '仅用于同名异义的稳定业务路径局部覆盖，优先于 messages 生效',
      }),
  })
  .strict()
  .meta({
    id: 'pageLocaleBundle',
    description: '单个目标语种的页面译文集合，至少包含一条 messages 或 overrides',
  });

export const pageI18nZ = z
  .object({
    defaultLocale: localeCodeZ.optional().meta({
      description: '页面源文本所属语种，省略默认 zh-CN',
    }),
    locales: z.record(localeCodeZ, pageLocaleBundleZ).meta({
      description: '目标语种编码到译文集合的映射，至少声明一个目标语种',
    }),
  })
  .strict()
  .meta({
    id: 'pageI18n',
    description:
      '页面多语言译文（6.143）：原业务节点保持源语言写法，此处承载自包含目标语种译文与极少数局部覆盖',
  });

export type LocaleCode = z.infer<typeof localeCodeZ>;
export type PageLocaleBundle = z.infer<typeof pageLocaleBundleZ>;
export type PageI18n = z.infer<typeof pageI18nZ>;
