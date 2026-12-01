// Cliente de Claude compartido por todos los agentes.
import Anthropic from '@anthropic-ai/sdk';
import { entorno } from '../config.js';

let cliente = null;

export function claude() {
  if (!entorno.hayIA || entorno.asistente === 'guiado') return null;
  if (!cliente) cliente = new Anthropic({ maxRetries: 3, timeout: 120_000 });
  return cliente;
}

/**
 * Parámetros comunes: modelo, nivel de esfuerzo y respaldo automático
 * (si el modelo principal rechaza una petición, el servidor la repite con otro modelo).
 */
export function parametrosBase(extra = {}) {
  const base = {
    model: entorno.modelo,
    max_tokens: 16000,
    output_config: { effort: entorno.esfuerzo, ...(extra.output_config || {}) },
  };
  if (entorno.respaldoModelos) {
    base.betas = ['server-side-fallback-2026-07-01'];
    base.fallbacks = 'default';
  }
  const { output_config, ...resto } = extra;
  return { ...base, ...resto };
}

/** Texto final de una respuesta (ignora bloques de pensamiento y de herramientas). */
export function textoDe(mensaje) {
  return (mensaje?.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

export function describirError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Clave de Anthropic inválida (revisa ANTHROPIC_API_KEY).';
  if (err instanceof Anthropic.RateLimitError) return 'Límite de uso de la IA alcanzado; se reintentará.';
  if (err instanceof Anthropic.APIConnectionError) return 'Sin conexión con el servicio de IA.';
  if (err instanceof Anthropic.APIError) return `Error del servicio de IA (${err.status}): ${err.message}`;
  return err?.message || String(err);
}
