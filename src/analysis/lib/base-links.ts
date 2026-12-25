/** Public addresses of the records at their sources. */

export function baseContractUrl(contractId: number | string): string {
  return `https://www.base.gov.pt/Base4/pt/detalhe/?type=contratos&id=${contractId}`;
}

export function baseEntitySearchUrl(nif: string): string {
  return `https://www.base.gov.pt/Base4/pt/pesquisa/?type=entidades&texto=${encodeURIComponent(nif)}`;
}

export function eptHolderUrl(holderId: number): string {
  return `https://entidadetransparencia.pt/titularidades/holder-${holderId}/declaracoes`;
}
