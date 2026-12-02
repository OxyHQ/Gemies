import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('requires a source effect declaration on every built-in tool', () => {
  const root = join(import.meta.dirname, '..', '..');
  const missing: string[] = [];
  let checked = 0;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.parentPath.includes('__tests__'))
      continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(root, file);
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const aiTools = new Set(
      source.statements.flatMap((stmt) => {
        if (
          !ts.isImportDeclaration(stmt) ||
          !ts.isStringLiteral(stmt.moduleSpecifier) ||
          stmt.moduleSpecifier.text !== 'ai'
        )
          return [];
        const names = stmt.importClause?.namedBindings;
        return names && ts.isNamedImports(names)
          ? names.elements.flatMap((elem) =>
              (elem.propertyName ?? elem.name).text === 'tool' ? [elem.name.text] : [],
            )
          : [];
      }),
    );
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        aiTools.has(node.expression.text)
      ) {
        // These factories take their declarations from an authenticated registry or connector.
        const catalog = path === 'tools/oxy-services.ts' || path === 'tools/mcp.ts';
        if (!catalog) {
          checked++;
          const parent = node.parent;
          if (
            !ts.isCallExpression(parent) ||
            parent.expression.getText(source) !== 'declareToolEffect' ||
            parent.arguments.length < 2
          ) {
            missing.push(
              `${path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  expect(checked).toBeGreaterThan(35);
  expect(missing).toEqual([]);
});
