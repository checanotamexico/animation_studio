# Operación — Michiestudio IA Animacion

Guía para quien opera la plataforma en producción (Vercel + Supabase). Complementa
el [Manual de usuario](./MANUAL_DE_USUARIO.md).

## 1. Infraestructura

| Pieza | Dónde vive | Notas |
|---|---|---|
| Aplicación Next.js | Vercel (proyecto `animation_studio`) | Funciones Node; el worker de IA y la retención corren aquí. |
| Base de datos, Auth, Storage | Supabase (región **us-east-1**) | Bucket privado `studio-assets`. |
| Disparo del worker | Supabase Cron (`studio-generation-worker`, cada minuto) | Llama a `/api/tasks/process` con `pg_net`. |
| Retención PD-06 | Supabase Cron (`studio-retention-daily`, 05:41 UTC) | Llama a `/api/ops/retention`. |
| Limpieza del historial de cron | Supabase Cron (`studio-cron-history-cleanup`, 04:17 UTC) | Conserva 7 días. |

Los datos se guardan en Estados Unidos (us-east-1). El aviso de privacidad debe
mencionar esta **transferencia internacional** de datos personales.

## 2. Secretos y variables

| Secreto | Dónde | Uso |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel (sensible) | Worker, retención. Nunca en el navegador. |
| `INTERNAL_WORKER_TOKEN` | Vercel (sensible) **y** Vault `studio_worker_token` | Autoriza a Supabase Cron. Deben coincidir. |
| `CRON_SECRET` | Vercel (opcional) | Alternativa para Vercel Cron. |
| `studio_worker_url` | Supabase Vault | `https://<app>/api/tasks/process`. La URL de retención se deriva de ella. |
| `RETENTION_PURGE_ENABLED` | Vercel | `true` para borrar archivos. Sin ella, la retención es un **simulacro**. |
| Claves de proveedores de IA | Vercel (sensible) | `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, etc. |
| `ELEVENLABS_ALLOWED_VOICE_IDS`, `ELEVENLABS_DEFAULT_VOICE_ID` | Vercel | Voces autorizadas (sin clonación). |

### Rotación de secretos (cada 90 días o ante sospecha de fuga)

1. **Token del worker**:
   - Genera un valor nuevo en SQL:
     ```sql
     select vault.update_secret(
       (select id from vault.secrets where name = 'studio_worker_token'),
       encode(extensions.gen_random_bytes(32), 'hex')
     );
     ```
   - Cópialo a `INTERNAL_WORKER_TOKEN` en Vercel.
   - Redespliega.
   - Durante el redespliegue el cron puede recibir algunos 401. Se recupera solo, porque las tareas quedan en cola.
2. **Service role de Supabase**: rótala en *Project Settings → API*, actualiza Vercel y redespliega.
3. **Claves de IA**: rótalas en el panel del proveedor, actualiza Vercel y redespliega.
4. Registra la rotación (fecha, responsable) en la bitácora del equipo.

## 3. Respaldos, RPO y RTO

| Qué | Cómo | Frecuencia |
|---|---|---|
| Base de datos | PITR de Supabase, mínimo 7 días (requiere plan Pro + add-on PITR) | Continuo |
| Base de datos (respaldo lógico) | `supabase db dump` a almacenamiento externo cifrado | Semanal |
| Bucket `studio-assets` | Copia con la API de Storage o `rclone` (S3 compatible) a un bucket externo | Semanal |
| Exportación por workspace | **Miembros → Exportar datos del workspace** (JSON + manifiesto de archivos) | Bajo demanda |

- **RPO** (pérdida máxima de datos): base de datos ≤ 5 min con PITR (≤ 7 días sin PITR); archivos ≤ 7 días.
- **RTO** (tiempo de recuperación): ≤ 4 h para la base de datos; ≤ 24 h para todos los archivos.

### Prueba de restauración (trimestral)

1. Crea un proyecto Supabase temporal (o una rama).
2. Restaura el último respaldo lógico:
   ```bash
   psql "$TEMP_DB_URL" -f respaldo.sql
   ```
3. Copia una muestra de archivos del bucket externo al bucket temporal.
4. Apunta un despliegue de vista previa de Vercel a ese proyecto.
5. Verifica:
   - inicio de sesión;
   - abrir un episodio;
   - reproducir una salida aprobada;
   - descargar un master.
6. Anota el tiempo real en la bitácora y compáralo con el RTO.
7. Borra el proyecto temporal.

### Restauración en producción (incidente)

1. Declara el incidente y avisa al equipo. Congela despliegues.
2. Decide el punto de restauración: PITR (*Database → Backups → Point in time*) o el último respaldo lógico.
3. Antes de restaurar, desactiva el cron del worker:
   ```sql
   select cron.unschedule('studio-generation-worker');
   ```
4. Restaura y verifica `supabase_migrations.schema_migrations`.
5. Reactiva el cron:
   ```sql
   select cron.schedule('studio-generation-worker', '* * * * *',
     $$ select generation_internal.trigger_worker() $$);
   ```
6. Valida el flujo principal (login → episodio → revisión → exportación) y cierra el incidente con un post-mortem.

## 4. Retención de datos (PD-06)

| Dato | Retención | Acción automática |
|---|---|---|
| Masters aprobados y activos `APPROVED` | Indefinida | — |
| Versiones `OBSOLETE` | Fila indefinida; archivo 12 meses | Se borra el archivo; la fila se conserva |
| Salidas de IA no promovidas ni aprobadas | 90 días tras aprobar el episodio | Se borra el archivo; prompt, proveedor y costo se conservan |
| Exportaciones no aprobadas | 180 días | Se borran sus archivos |
| Auditoría | 3 años | Archivar fuera de línea (exportación CSV/JSON) y conservar |
| Consentimientos | Mientras se usen + 2 años | Revisión manual anual |
| Cuentas | Suspender, no borrar | Anonimizar a petición ("Usuario eliminado") |

**Cómo funciona la retención automática**

- Cada día `studio-retention-daily` llama a `/api/ops/retention`.
- La ruta pide candidatos a la base con `retention_candidates`, que solo acepta rutas dentro de la carpeta del propio workspace y nunca URLs externas.
- Borra los archivos con la API de Storage.
- Registra cada archivo en `retention_purge_log` y en la auditoría (`retention_file_purged`).

**Activación**

1. Verifica los candidatos en modo simulacro:
   ```bash
   curl -X POST -H "Authorization: Bearer $INTERNAL_WORKER_TOKEN" \
     "https://<app>/api/ops/retention?dry_run=1"
   ```
2. Revisa los conteos por tipo.
3. Define `RETENTION_PURGE_ENABLED=true` en Vercel y redespliega.

### Anonimizar una cuenta (derecho ARCO / supresión)

1. En **Administración → Miembros**, suspende a la persona en el workspace.
2. Pulsa **Anonimizar**. Su nombre pasa a "Usuario eliminado" y se borra el correo del perfil. El historial y la auditoría se conservan.
3. Si la persona pide además borrar su acceso, elimina su usuario en *Supabase → Authentication* (las filas históricas no dependen de él).

La anonimización se rechaza si la cuenta sigue activa en otro workspace.

### Eliminar un workspace completo

No hay botón en la aplicación (es irreversible). Procedimiento:

1. Un Producer Admin descarga la exportación JSON del workspace y la entrega al cliente.
2. Copia los archivos listados en `storage_manifest.paths` si el cliente los pide.
3. En SQL (rol `postgres`), borra los objetos de Storage con prefijo `<workspace_id>/` usando la API de Storage.
4. Exporta la auditoría del workspace (**Seguimiento → Auditoría → Descargar CSV**) y archívala 3 años fuera de línea.
5. El registro de auditoría es inmutable: el trigger `guard_audit_logs` impide borrarlo, y con él el borrado en cascada del workspace. La eliminación definitiva la hace una persona con acceso de administrador de base de datos, en una ventana supervisada:
   1. deshabilita temporalmente el trigger;
   2. ejecuta:
      ```sql
      delete from public.workspaces where id = '<workspace_id>';
      ```
   3. vuelve a habilitar el trigger en la misma transacción.
6. Documenta la solicitud y la fecha de ejecución.

## 5. Monitoreo y soporte

| Señal | Dónde |
|---|---|
| Salud de la cola de IA | Panel **Producción**; RPC `generation_health()` |
| Validación audiovisual de exportaciones | Logs (`export_validation_completed`), panel **Exportación → Detalle** y [Guía de validación](./VALIDACION_EXPORTACION.md) |
| Errores de funciones | Vercel → *Logs* (`[ops/retention]`, `generation.*`) |
| Ejecuciones de cron | `select * from cron.job_run_details order by start_time desc limit 20;` |
| Respuestas de `pg_net` | `select * from net._http_response order by created desc limit 20;` |
| Seguridad | Supabase → *Advisors* (revisar mensualmente) |
| KPIs del piloto | **Seguimiento → Reporte del piloto** |

**Responsables de soporte**

| Área | Responsable |
|---|---|
| Plataforma (Vercel, Supabase, secretos) | Producer Admin del estudio |
| Proveedores de IA (cuotas, facturación) | Producer Admin |
| Calidad y revisión | Creative Director |
| Incidentes de privacidad | Producer Admin + responsable legal |

Tiempo de respuesta objetivo: incidentes críticos (servicio caído, fuga de datos) en ≤ 4 h hábiles; el resto en ≤ 2 días hábiles.

## 6. Aviso de privacidad (puntos mínimos)

El aviso de privacidad del estudio debe mencionar:
- **Responsable**: Checa Nota México.
- **Datos que se tratan**: nombre, correo, actividad en la plataforma y archivos de producción.
- **Finalidad**: operar la producción y auditar cambios.
- **Transferencias**:
  - almacenamiento en EE. UU. (Supabase us-east-1, Vercel);
  - proveedores de IA a los que se envían prompts (Google, ElevenLabs, etc.).
- **Plazos de conservación**: sección 4.
- **Derechos ARCO** y el procedimiento de anonimización.
- La voz y la imagen de personas reales solo se usan con consentimiento documentado, y nunca para clonación no autorizada.
