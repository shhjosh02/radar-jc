// === BLOQUE 1: Normalización de entradas ===
// Recibe texto del usuario, elimina tildes y devuelve una forma estable para comparar.
export function normalizarTexto(texto) {
  return texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/gu, '');
}

// Recibe un comando de Telegram y normaliza solo su nombre, sin cambiar sus argumentos.
export function normalizarComando(texto) {
  return texto.replace(/^(\/[^\s@]+)(@[^\s]+)?/u, (_, comando, bot = '') =>
    `${normalizarTexto(comando)}${bot}`);
}
