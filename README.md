# Lector de pools de Solana

Una sola función. Le pasas una dirección de billetera y te devuelve sus posiciones
de liquidez en **Orca**, **Raydium** y **Meteora**, con su valor, su rango y las
comisiones pendientes.

```
GET /api/solana?wallet=EWgX…
```

## Por qué existe

Los RPC gratuitos de Solana **no permiten** preguntar "qué posiciones tiene esta
billetera" desde un navegador: lo rechazan por ser una consulta indexada. Aquí sí
se puede, porque la clave se queda en el servidor y nunca llega al visitante.

## Cómo se pone en marcha

1. Saca una clave gratuita en **[helius.dev](https://helius.dev)**.
2. En **Vercel** → *Add New* → *Project* → importa este repositorio.
3. Antes de desplegar, en **Environment Variables** añade:

   | Nombre | Valor |
   |---|---|
   | `HELIUS_KEY` | la clave que acabas de sacar |

4. *Deploy*. Te queda una dirección del tipo `https://…vercel.app/api/solana`.

Esa dirección es la que hay que poner en `PROXY_SOLANA`, dentro de la herramienta
de alumnos y de la página de pools.

## Qué devuelve

```json
{
  "wallet": "EWgX…",
  "generado": "2026-12-23T10:00:00.000Z",
  "posiciones": [
    { "par": "SOL/USDC", "proto": "Orca", "valor": 724.06, "comis": 10.48,
      "pmin": 52.70, "pmax": 66.02, "pnow": 59.06, "cur": [ … ] }
  ]
}
```

No guarda nada ni registra quién pregunta. Lo único que almacena es la caché de
Vercel durante un minuto, para no machacar el RPC si varios alumnos miran a la vez.
