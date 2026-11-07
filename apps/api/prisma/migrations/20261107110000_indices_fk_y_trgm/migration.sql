-- Recreates the trigram index that 20261028041655 dropped as "drift" (it is
-- now declared in schema.prisma), and indexes every child foreign key: the
-- RLS policies and the cascade deletes join on them.

-- CreateIndex
CREATE INDEX "facturas_comercioNombreNormalizado_trgm_idx" ON "facturas" USING GIN ("comercioNombreNormalizado" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "items_factura_facturaId_idx" ON "items_factura"("facturaId");

-- CreateIndex
CREATE INDEX "correcciones_manuales_facturaId_idx" ON "correcciones_manuales"("facturaId");

-- CreateIndex
CREATE INDEX "extracciones_crudas_facturaId_idx" ON "extracciones_crudas"("facturaId");

-- CreateIndex
CREATE INDEX "validaciones_dian_facturaId_idx" ON "validaciones_dian"("facturaId");

-- CreateIndex
CREATE UNIQUE INDEX "marcas_posible_duplicado_par_key" ON "marcas_posible_duplicado"("facturaOriginalId", "facturaCandidataId");

-- CreateIndex
CREATE INDEX "marcas_posible_duplicado_facturaCandidataId_idx" ON "marcas_posible_duplicado"("facturaCandidataId");

-- CreateIndex
CREATE INDEX "sesiones_userId_idx" ON "sesiones"("userId");

-- CreateIndex
CREATE INDEX "cuentas_auth_userId_idx" ON "cuentas_auth"("userId");
