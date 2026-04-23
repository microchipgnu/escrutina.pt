/**
 * Known EpT list-row templates, identified by surveying all 6,918 politico
 * files: each entry maps a row-template UUID to the semantic meaning of its
 * columns. Built from empirical column-signature analysis (see git history
 * for the probe script).
 *
 * Use this map when you want to pull a specific declared fact (e.g. "NIPC of
 * a company the titular worked for") out of the otherwise-opaque list rows.
 */

export type TemplateKind =
  | "activities"
  | "shareholdings"
  | "supports_benefits"
  | "other_activities"
  | "real_estate"
  | "joint_property_co_owners"
  | "other_situations";

export interface ListTemplate {
  uuid: string;
  kind: TemplateKind;
  label: string;
  /** Column that contains the related company/entity NIF/NIPC, when any. */
  nifCol?: string;
  /** Column with the entity name (for human display in leads). */
  entityNameCol?: string;
  /** Column with the declared role/title/position text. */
  roleCol?: string;
  /** Column with a start date. */
  startDateCol?: string;
  /** Column with an end date (null means ongoing). */
  endDateCol?: string;
  /** Column with a monetary/percentage value. */
  valueCol?: string;
}

export const LIST_TEMPLATES: Record<string, ListTemplate> = {
  // 13,363 rows across 3,177 politicos. The activities / jobs / directorships list.
  //   col1: role/title (e.g. "Funcionário Comissão Europeia", "Eng. Civil")
  //   col2: employer name
  //   col3: sector / nature of activity
  //   col4: city
  //   col5: numeric flag (0/1)
  //   col6: start date
  //   col7: end date (null = ongoing)
  //   col8: bool (false)
  //   col9: employer NIF/NIPC (95% 9-digit)
  "2c6d9562-dea5-488b-9afe-42519c636daf": {
    uuid: "2c6d9562-dea5-488b-9afe-42519c636daf",
    kind: "activities",
    label: "Atividades (profissionais, cargos, administração)",
    nifCol: "col9",
    entityNameCol: "col2",
    roleCol: "col1",
    startDateCol: "col6",
    endDateCol: "col7",
  },
  // 1,620 rows across 621 politicos. The shareholdings list (Quotas/Ações).
  //   col1: company name
  //   col2: country / sector
  //   col3: address
  //   col4: monetary value (participation value in EUR)
  //   col5: percentage of capital
  //   col6: nature code (number)
  //   col7: company NIF/NIPC (98% 9-digit)
  //   col8: ownership/holder code
  "9b58c917-b14c-4eed-9b3c-40c3d99d45da": {
    uuid: "9b58c917-b14c-4eed-9b3c-40c3d99d45da",
    kind: "shareholdings",
    label: "Participações sociais (quotas, ações)",
    nifCol: "col7",
    entityNameCol: "col1",
    valueCol: "col4",
  },
  // 1,059 rows across 334 politicos. Supports and benefits received.
  //   col1: type ("Senha Presença…", "Porto Solidário")
  //   col2: entity name
  //   col3: nature (Autarquia, Empresa Municipal)
  //   col4: description
  //   col5: date
  //   col6: entity NIF/NIPC (93% 9-digit)
  //   col7: end date
  //   col8: value code
  //   col9: notes
  "62fb0107-a68d-4ba2-822b-bc8adc54369b": {
    uuid: "62fb0107-a68d-4ba2-822b-bc8adc54369b",
    kind: "supports_benefits",
    label: "Apoios e benefícios recebidos",
    nifCol: "col6",
    entityNameCol: "col2",
    roleCol: "col1",
    startDateCol: "col5",
    endDateCol: "col7",
  },
  // 943 rows across 203 politicos. Other activities (training, professional membership).
  //   col1: type ("Formação")
  //   col2: entity name
  //   col3: sector
  //   col4: city
  //   col5: start date
  //   col6: entity NIF/NIPC (94% 9-digit)
  //   col7: end date
  //   col8: bool
  "b1f8c095-fe0c-4bb3-b493-902dc0c31232": {
    uuid: "b1f8c095-fe0c-4bb3-b493-902dc0c31232",
    kind: "other_activities",
    label: "Outras atividades (formação, associações, órgãos)",
    nifCol: "col6",
    entityNameCol: "col2",
    roleCol: "col1",
    startDateCol: "col5",
    endDateCol: "col7",
  },
  // 2,947 rows across 1,163 politicos. Real estate holdings — ownership fractions,
  // usually without a company NIF (natural-person or co-owner of joint property).
  "70fdd906-58d5-4682-967d-90ae90805436": {
    uuid: "70fdd906-58d5-4682-967d-90ae90805436",
    kind: "real_estate",
    label: "Património imobiliário",
    valueCol: "col4",
  },
  // 1,602 rows across 277 politicos. Co-owners of joint property — NIFs are
  // natural persons, not companies.
  "112c6561-4a51-4f79-b637-bbd8d2c0c74c": {
    uuid: "112c6561-4a51-4f79-b637-bbd8d2c0c74c",
    kind: "joint_property_co_owners",
    label: "Compropriedade / co-titulares",
    nifCol: "col17",
  },
  // 239 rows across 91 politicos. Miscellaneous.
  "fd85f91f-2803-41bc-b315-ede3a4a66d4e": {
    uuid: "fd85f91f-2803-41bc-b315-ede3a4a66d4e",
    kind: "other_situations",
    label: "Outras situações",
    roleCol: "col5",
    entityNameCol: "col4",
  },
};

/** Templates whose nifCol typically holds a *company* NIPC (not a person). */
export const COMPANY_NIF_TEMPLATES = [
  "2c6d9562-dea5-488b-9afe-42519c636daf", // activities
  "9b58c917-b14c-4eed-9b3c-40c3d99d45da", // shareholdings
  "62fb0107-a68d-4ba2-822b-bc8adc54369b", // supports_benefits
  "b1f8c095-fe0c-4bb3-b493-902dc0c31232", // other_activities
] as const;
