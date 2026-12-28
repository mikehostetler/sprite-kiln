import Config

home = System.fetch_env!("JIDOKA_HOME")
secret = System.fetch_env!("SECRET_KEY_BASE")
key = System.fetch_env!("JIDOKA_DATABASE_KEY_HEX")
true = Regex.match?(~r/\A[0-9a-fA-F]{64}\z/, key)
System.delete_env("JIDOKA_DATABASE_KEY_HEX")
config :jidoka, data_root: home
config :jidoka, Jidoka.Repo.Sqlite,
  database: Path.join([home, "state", "jidoka.sqlite3"]),
  encryption: [cipher: "aegis256", key: key],
  experimental: [:index_method],
  pool_size: 1,
  timeout: 15_000,
  busy_timeout: 20_000,
  default_transaction_mode: :immediate

config :jidoka, Jidoka.Vault,
  key: Plug.Crypto.KeyGenerator.generate(secret, "kiln/jidoka/vault/v1", length: 32)

config :jido_kiln, fork_controller: true, orbs: %{mode: :off, provider: "kiln-controller"}
origins = ["//localhost", "//127.0.0.1"]
origins = case System.get_env("KILN_WEB_HOST") do
  nil -> origins
  host ->
    true = Regex.match?(~r/\A[a-z0-9-]+\.sprites\.app\z/, host)
    ["https://" <> host | origins]
end
config :jido_kiln, Jido.KilnWeb.Endpoint,
  server: System.get_env("PHX_SERVER") == "true",
  check_origin: origins,
  url: [host: "localhost", port: 8080],
  secret_key_base: secret,
  http: [ip: {127, 0, 0, 1}, port: 8080]
