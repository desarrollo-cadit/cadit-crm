import { z } from "zod";

/**
 * "Dar de baja" una inscripción. Pura y sin base.
 *
 * Borrar (`enrollment-cancel.ts`) es para el error de carga del mismo día y se
 * niega ante cualquier historial. La BAJA es para quien cursó o pagó algo y
 * deja el grupo: no se borra nada (pagos, facturas, notas, certificados,
 * entregas quedan), solo se marca la inscripción y se le corta el acceso.
 *
 * La baja de una MADRE (especialización) arrastra a sus módulos; un módulo
 * suelto no se da de baja por su cuenta: su acceso es el de la madre.
 */

export const MODOS_DE_CUOTAS = ["cancel", "keep"] as const;
/** `cancel`: lo que falta cobrar deja de deberse. `keep`: sigue siendo deuda cobrable. */
export type ModoDeCuotas = (typeof MODOS_DE_CUOTAS)[number];

/** Lo que queda guardado en `enrollment.withdrawn_debt` para saber qué se decidió. */
export type DeudaDeBaja = "cancelled" | "kept";

export const bajaSchema = z
  .object({
    reason: z.string().trim().min(3, "Contá por qué se da de baja (mínimo 3 caracteres)").max(500),
    pendingInstallments: z.enum(MODOS_DE_CUOTAS),
  })
  .strict();
export type BajaInput = z.infer<typeof bajaSchema>;

export type InscripcionParaBaja = {
  contacto: string;
  grupo: string;
  /** `cohort_id` presente. El lead general no es una cursada. */
  tieneGrupo: boolean;
  /** Es la cursada de un módulo (`parent_enrollment_id` presente). */
  esHija: boolean;
  /** Tiene `workshop_registration`. */
  esTaller: boolean;
  yaDeBaja: boolean;
  /** Módulos hijos que se van con la madre. */
  modulos: number;
};

export type DecisionDeBaja =
  | { ok: true; motivo: string }
  | {
      ok: false;
      status: 409 | 422;
      code: "ya_de_baja" | "no_es_de_un_grupo" | "es_un_modulo" | "es_un_taller";
      motivo: string;
    };

export function decidirBaja(i: InscripcionParaBaja): DecisionDeBaja {
  if (i.yaDeBaja) {
    return {
      ok: false,
      status: 409,
      code: "ya_de_baja",
      motivo: `${i.contacto} ya está dado de baja de ${i.grupo}.`,
    };
  }
  if (!i.tieneGrupo) {
    return {
      ok: false,
      status: 422,
      code: "no_es_de_un_grupo",
      motivo: "No es una inscripción a un grupo: es la tarjeta de seguimiento del contacto.",
    };
  }
  if (i.esHija) {
    return {
      ok: false,
      status: 422,
      code: "es_un_modulo",
      motivo:
        "Es la cursada de un módulo: la baja se da en la inscripción a la especialización completa.",
    };
  }
  if (i.esTaller) {
    return {
      ok: false,
      status: 422,
      code: "es_un_taller",
      motivo: "Es una inscripción a un taller: se gestiona desde Talleres.",
    };
  }
  const conModulos = i.modulos > 0 ? ` (y sus ${i.modulos} módulos)` : "";
  return {
    ok: true,
    motivo:
      `${i.contacto} deja ${i.grupo}${conModulos}: no va a ver más el contenido. ` +
      "Sus pagos, notas y certificados se conservan.",
  };
}

export type CuotaParaBaja = {
  id: string;
  /** Centésimos. */
  amount: number;
  /** Pagos NO anulados imputados a la cuota, en centésimos. */
  paid: number;
  canceledAt: Date | null;
};

export type PlanDeCuotasDeBaja = {
  /** Ids de las cuotas a anular (`canceledAt`). */
  cancelar: string[];
  /** Lo que deja de deberse con esta baja, en centésimos. */
  importeAnulado: number;
  /** Lo que sigue siendo deuda después de la baja, en centésimos. */
  importeQueda: number;
};

const saldo = (c: CuotaParaBaja) => Math.max(0, c.amount - c.paid);

/**
 * Qué se hace con las cuotas al dar de baja.
 *
 * - `keep`: ninguna se toca; el saldo sigue siendo deuda.
 * - `cancel`: se anulan las vigentes con saldo, con el mismo mecanismo que usa
 *   `replaceInstallmentPlan` (`canceledAt`, nunca un DELETE). Una cuota a
 *   medio pagar se anula igual: sus pagos siguen imputados a ella (no se
 *   tocan) y solo lo que faltaba deja de deberse. Las pagadas enteras y las
 *   ya anuladas quedan como están.
 */
export function planDeCuotasDeBaja(
  cuotas: readonly CuotaParaBaja[],
  modo: ModoDeCuotas
): PlanDeCuotasDeBaja {
  const vigentes = cuotas.filter((c) => !c.canceledAt);
  const conSaldo = vigentes.filter((c) => saldo(c) > 0);
  const total = conSaldo.reduce((s, c) => s + saldo(c), 0);
  if (modo === "keep") return { cancelar: [], importeAnulado: 0, importeQueda: total };
  return { cancelar: conSaldo.map((c) => c.id), importeAnulado: total, importeQueda: 0 };
}

/**
 * ¿Su deuda se ve en Cobros / morosidad / Facturación? Una baja con las cuotas
 * anuladas no debe nada; con las cuotas dejadas pendientes, sí. Es la misma
 * regla que `conDeudaPorBaja` aplica en SQL.
 */
export function deudaVisible(e: { withdrawnAt: Date | null; withdrawnDebt: DeudaDeBaja | null }): boolean {
  return !(e.withdrawnAt !== null && e.withdrawnDebt === "cancelled");
}

/** Lo que está en juego al elegir entre anular o dejar pendiente: cuotas vigentes o venta sin plan. */
export function importeEnJuego(v: { pendiente: number; ventaSinPlan: number }): number {
  return v.pendiente + v.ventaSinPlan;
}
