import { relative } from "node:path";
import ts from "typescript";

// Public SDK entries point into dist. Standalone component packages point at the
// corresponding src entry so the workspace can consume them before a build.
function declarationEntries(directory, exports) {
  const targets = new Set();
  function collect(value) {
    if (typeof value === "string") {
      const declaration = value
        .replace(/^\.\/(?:src|dist)\//, "")
        .replace(/(?<!\.d)\.(?:[jt]sx?|([mc])[jt]s)$/, (_, kind) => `.d.${kind ?? ""}ts`);
      if (/\.d\.[cm]?ts$/.test(declaration)) targets.add(declaration);
    } else if (value && typeof value === "object") {
      for (const target of Object.values(value)) collect(target);
    }
  }
  collect(exports);
  if (!targets.size) return [];
  return ts.sys.readDirectory(directory, [".d.ts", ".d.mts", ".d.cts"], undefined, [...targets]);
}

function suggestedName(name) {
  return name
    .split(/_+/)
    .filter(Boolean)
    .map((part, index) => {
      const word = part === part.toUpperCase() ? part.toLowerCase() : part;
      return index
        ? word[0].toUpperCase() + word.slice(1)
        : word.replace(/^[A-Z]+(?=[A-Z][a-z]|$)|^[A-Z]/, (prefix) => prefix.toLowerCase());
    })
    .join("");
}

export function checkPropertyCasing(directory, manifest) {
  const roots = declarationEntries(directory, manifest.exports);
  if (!roots.length)
    throw new Error(`No public declaration entry points found for ${manifest.name}.`);
  const program = ts.createProgram(roots, {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ESNext,
    strict: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  const exceptions = new Set(manifest.checkoutKit?.apiPropertyCasingExceptions ?? []);
  const findings = new Map();
  const seen = new Set();
  const activeGenerics = new Set();
  const isPlatform = (declaration) =>
    program.isSourceFileDefaultLibrary(declaration.getSourceFile());

  function visit(type, path) {
    if (!type || seen.has(type)) return;
    seen.add(type);
    const reference =
      type.flags & ts.TypeFlags.Object && type.objectFlags & ts.ObjectFlags.Reference;
    const args = type.aliasTypeArguments ?? (reference ? checker.getTypeArguments(type) : []);
    const definition = type.aliasSymbol ?? type.target?.symbol;
    const generic = args.length > 0 && definition?.declarations?.some((node) => !isPlatform(node));
    if (generic && activeGenerics.has(definition)) {
      // A recursive declaration can instantiate a fresh type on every edge,
      // e.g. Tree<T> -> Tree<T[]>. Only its arguments can introduce new fields.
      for (const argument of args) visit(argument, path);
      return;
    }
    if (generic) activeGenerics.add(definition);
    visitMembers(type, path);
    if (generic) activeGenerics.delete(definition);
  }

  function visitMembers(type, path) {
    if (type.isUnionOrIntersection()) {
      for (const member of type.types) visit(member, path);
      return;
    }
    if (type.isTypeParameter()) {
      visit(checker.getBaseConstraintOfType(type), path);
      return;
    }
    if (!(type.flags & ts.TypeFlags.Object)) return;

    // Inspect the payload inside Promise<T>, arrays and DOM event wrappers.
    // Their built-in methods and properties are outside the component contract.
    const platformType = type.symbol?.declarations?.every(isPlatform);
    if (
      checker.isTupleType(type) ||
      (platformType && !(type.objectFlags & ts.ObjectFlags.Mapped))
    ) {
      if (type.objectFlags & ts.ObjectFlags.Reference) {
        for (const argument of checker.getTypeArguments(type)) visit(argument, path);
      }
      return;
    }

    for (const kind of [ts.SignatureKind.Call, ts.SignatureKind.Construct]) {
      for (const signature of checker.getSignaturesOfType(type, kind)) {
        for (const parameter of signature.getParameters()) {
          const declaration = parameter.valueDeclaration ?? signature.getDeclaration();
          if (declaration) visit(checker.getTypeOfSymbolAtLocation(parameter, declaration), path);
        }
        visit(signature.getReturnType(), path);
      }
    }
    for (const index of checker.getIndexInfosOfType(type)) visit(index.type, path);
    for (const property of type.getProperties()) {
      const declaration = property.valueDeclaration ?? property.declarations?.[0];
      if (
        declaration &&
        (ts.getCombinedModifierFlags(declaration) &
          (ts.ModifierFlags.Private | ts.ModifierFlags.Protected) ||
          (declaration.name && ts.isPrivateIdentifier(declaration.name)))
      )
        continue;
      const name = property.name;
      const field = `${path}.${name}`;
      if (declaration && isPlatform(declaration)) {
        // An inherited DOM property can carry a component-specific payload,
        // e.g. CustomEvent<Detail>.detail.
        visit(checker.getTypeOfSymbol(property), field);
        continue;
      }
      // Tag names, HTML attributes, computed symbols and arbitrary dictionary
      // keys are outside the JavaScript field naming convention.
      if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) && !/^[a-z][a-zA-Z0-9]*$/.test(name)) {
        const owner = declaration?.parent?.name?.getText();
        if (!owner || !exceptions.has(`${owner}.${name}`)) {
          const file = declaration?.getSourceFile();
          const location = file
            ? `${relative(directory, file.fileName)}:${file.getLineAndCharacterOfPosition(declaration.getStart()).line + 1}`
            : field;
          findings.set(
            `${location}:${declaration?.pos}:${name}`,
            `${field}: use ${suggestedName(name) || "a camelCase name"} (${location})`,
          );
        }
      }
      visit(checker.getTypeOfSymbol(property), field);
      for (const setter of property.declarations?.filter(ts.isSetAccessorDeclaration) ?? []) {
        visit(checker.getTypeAtLocation(setter.parameters.at(-1)), field);
      }
    }
  }

  for (const root of roots) {
    const source = program.getSourceFile(root);
    const module = checker.getSymbolAtLocation(source);
    if (!module) continue;
    for (const entry of checker.getExportsOfModule(module)) {
      const symbol = entry.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(entry) : entry;
      if (symbol.flags & ts.SymbolFlags.Type)
        visit(checker.getDeclaredTypeOfSymbol(symbol), entry.name);
      if (symbol.flags & ts.SymbolFlags.Value) {
        visit(checker.getTypeOfSymbolAtLocation(symbol, source), entry.name);
      }
    }
  }
  return [...findings.values()].toSorted();
}
