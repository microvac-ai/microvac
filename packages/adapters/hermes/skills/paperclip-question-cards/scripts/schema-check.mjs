// Local schema validation only. No API calls and no posting capability.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

try {
  const { createIssueThreadInteractionSchema } = await import(pathToFileURL(process.argv[2]).href);
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const result = createIssueThreadInteractionSchema.safeParse(input);
  const findings = result.success ? [] : result.error.issues.map(issue => ({
    code: 'NATIVE_SCHEMA', path: issue.path.join('.'), message: issue.message,
  }));
  // Report discarded keys and transformations of supplied values; never rewrite the input.
  // Defaults on absent keys are not transformations of a supplied literal.
  function differences(original, parsed, path = '') {
    if (!original || !parsed || typeof original !== 'object' || typeof parsed !== 'object'
        || Array.isArray(original) !== Array.isArray(parsed)) {
      if (!Object.is(original, parsed)) findings.push({
        code: 'NATIVE_TRANSFORM', path,
        message: 'Le schéma natif transforme cette valeur ; vérifier sa forme exacte avant envoi. Aucune correction appliquée.',
      });
      return;
    }
    for (const key of Object.keys(original)) {
      const next = path ? `${path}.${key}` : key;
      if (!Object.hasOwn(parsed, key)) findings.push({
        code: 'UNKNOWN_FIELD', path: next, message: 'Champ ignoré par le schéma Paperclip installé.',
      });
      else differences(original[key], parsed[key], next);
    }
  }
  if (result.success) differences(input, result.data);
  console.log(JSON.stringify({ checked: true, valid: result.success, findings }));
} catch {
  // Do not echo input, local runtime credentials, or arbitrary module error text.
  console.log(JSON.stringify({ checked: false, valid: null, findings: [{
    code: 'SCHEMA_UNAVAILABLE', path: '', message: 'Schéma natif indisponible ; validation non attestée.',
  }] }));
}
