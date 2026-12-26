/**
 * Async esbuild runner invoked synchronously by `build-profile-pack.ts` so `esbuild` plugins
 * can AST-strip runtime-unused JSON Schema / Zod documentation strings from bundled `cli.mjs`
 * without altering source files or `mc-content/` documentation exports.
 */
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import ts from 'typescript';

function stripJsonSchemaDocs(value) {
  if (Array.isArray(value)) {
    return value.map(stripJsonSchemaDocs);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if ((k === 'description' || k === '$comment' || k === 'title') && typeof v === 'string') {
      continue;
    }
    if (k === 'examples' && Array.isArray(v)) {
      continue;
    }
    out[k] = stripJsonSchemaDocs(v);
  }
  return out;
}

function isStringExpression(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return true;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return isStringExpression(node.left) && isStringExpression(node.right);
  }
  return false;
}

function isMetaDescriptionProp(prop) {
  return (
    ts.isPropertyAssignment(prop) &&
    ts.isIdentifier(prop.name) &&
    prop.name.text === 'description' &&
    isStringExpression(prop.initializer)
  );
}

function transformSchemaCall(node, visit, factory) {
  if (!ts.isPropertyAccessExpression(node.expression)) {
    return ts.visitEachChild(node, visit, undefined);
  }
  const method = node.expression.name.text;
  if (method === 'describe' && node.arguments.length === 1 && isStringExpression(node.arguments[0])) {
    return visit(node.expression.expression);
  }
  if (method === 'meta' && node.arguments.length === 1 && ts.isObjectLiteralExpression(node.arguments[0])) {
    const kept = node.arguments[0].properties.filter((p) => !isMetaDescriptionProp(p));
    if (kept.length === 0) {
      return visit(node.expression.expression);
    }
    if (kept.length !== node.arguments[0].properties.length) {
      const nextTarget = visit(node.expression.expression);
      return factory.updateCallExpression(
        node,
        factory.updatePropertyAccessExpression(node.expression, nextTarget, node.expression.name),
        node.typeArguments,
        [factory.updateObjectLiteralExpression(node.arguments[0], kept)],
      );
    }
  }
  return ts.visitEachChild(node, visit, undefined);
}

function stripTsSchemaDocs(filePath, source) {
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const transformer = (ctx) => {
    const visit = (node) =>
      ts.isCallExpression(node)
        ? transformSchemaCall(node, visit, ctx.factory)
        : ts.visitEachChild(node, visit, ctx);
    return (root) => ts.visitNode(root, visit);
  };
  const res = ts.transform(sf, [transformer]);
  const printer = ts.createPrinter({ removeComments: true });
  const text = printer.printFile(res.transformed[0]);
  res.dispose();
  return text;
}

const ZOD_REGEXES_STUB = `const R=/$^/,F=()=>R;export const cuid=R,cuid2=R,ulid=R,xid=R,ksuid=R,nanoid=R,duration=R,extendedDuration=R,guid=R,uuid=F,uuid4=R,uuid6=R,uuid7=R,email=R,html5Email=R,rfc5322Email=R,unicodeEmail=R,idnEmail=R,browserEmail=R,emoji=F,ipv4=R,ipv6=R,mac=F,cidrv4=R,cidrv6=R,base64=R,base64url=R,hostname=R,domain=R,httpProtocol=R,e164=R,date=R,time=F,datetime=F,string=F,bigint=R,integer=R,number=R,boolean=R,lowercase=R,uppercase=R,hex=R,md5_hex=R,md5_base64=R,md5_base64url=R,sha1_hex=R,sha1_base64=R,sha1_base64url=R,sha256_hex=R,sha256_base64=R,sha256_base64url=R,sha384_hex=R,sha384_base64=R,sha384_base64url=R,sha512_hex=R,sha512_base64=R,sha512_base64url=R;`;

const AJV_UNUSED_KW = (kw) =>
  `Object.defineProperty(exports,"__esModule",{value:true});exports.default={keyword:${JSON.stringify(kw)},code(){}};`;

const UNUSED_ZOD_STRING_METHOD_RE =
  /^\s*inst\.(?:email|url|jwt|emoji|guid|uuid(?:v[467])?|nanoid|cuid2?|ulid|base64(?:url)?|xid|ksuid|ipv[46]|cidrv[46]|e164|datetime|date|time|duration|(?:safe)?(?:encode|decode|parseAsync|safeParseAsync)(?:Async)?|spa)\s*=.*$/gim;
const UNUSED_ZOD_TYPE_METHOD_RE =
  /^\s*(?:exactOptional|nonoptional|and|transform|prefault|catch|pipe|readonly)\([^)]*\)\s*\{\s*return [^\n}]*;\s*\},?\s*$/gm;

const stripSchemaDocsPlugin = {
  name: 'strip-runtime-schema-docs',
  setup(b) {
    b.onLoad({ filter: /zod[/\\]v4[/\\]core[/\\]regexes\.js$/ }, () => ({
      contents: ZOD_REGEXES_STUB,
      loader: 'js',
    }));
    b.onLoad({ filter: /zod[/\\]v4[/\\]classic[/\\]schemas\.js$/ }, (args) => ({
      contents: readFileSync(args.path, 'utf8')
        .replace(UNUSED_ZOD_STRING_METHOD_RE, '')
        .replace(UNUSED_ZOD_TYPE_METHOD_RE, ''),
      loader: 'js',
    }));
    b.onLoad(
      {
        filter:
          /ajv[/\\]dist[/\\]vocabularies[/\\](?:discriminator[/\\]index|applicator[/\\](?:prefixItems|items2020|additionalItems|contains|dependencies|patternProperties)|validation[/\\]multipleOf)\.js$/,
      },
      (args) => {
        const kw = args.path.includes('discriminator')
          ? 'discriminator'
          : args.path.split(/[/\\]/).pop().replace(/\.js$/, '');
        return { contents: AJV_UNUSED_KW(kw), loader: 'js' };
      },
    );
    b.onLoad({ filter: /ajv[/\\]dist[/\\]refs[/\\]data\.json$/ }, () => ({
      contents: '{}',
      loader: 'json',
    }));
    b.onLoad({ filter: /(?:contracts|ajv[/\\]dist[/\\]refs)[/\\].*\.json$/ }, (args) => ({
      contents: JSON.stringify(stripJsonSchemaDocs(JSON.parse(readFileSync(args.path, 'utf8')))),
      loader: 'json',
    }));
    b.onLoad({ filter: /packages[/\\]page[/\\]src[/\\]schema[/\\].*\.ts$/ }, (args) => ({
      contents: stripTsSchemaDocs(args.path, readFileSync(args.path, 'utf8')),
      loader: 'ts',
    }));
  },
};

const config = JSON.parse(readFileSync(0, 'utf8'));
await build({
  absWorkingDir: config.repoRoot,
  entryPoints: { cli: config.entryPath },
  outdir: config.toolsDir,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  charset: 'utf8',
  minify: true,
  legalComments: 'none',
  plugins: [stripSchemaDocsPlugin],
  alias: config.alias,
  banner: {
    js: 'import {createRequire as __mcCreateRequire} from "node:module"; const require = __mcCreateRequire(import.meta.url);',
  },
});
