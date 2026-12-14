/** Módulos só do servidor (SMTP, Stripe, Postgres de rede): no navegador não existem. */
class Unavailable {
  constructor() {
    throw new Error('Indisponível no modo navegador.');
  }
}
export const createTransport = () => {
  throw new Error('Indisponível no modo navegador.');
};
export const Pool = Unavailable;
export const Client = Unavailable;
export default Object.assign(Unavailable, {
  createTransport,
  Pool: Unavailable,
  Client: Unavailable,
});
