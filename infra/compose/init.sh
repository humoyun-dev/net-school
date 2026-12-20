#!/bin/sh
# Yangi hub'ni bir marta sozlaydi: sirlar, lokal CA bilan imzolangan TLS sertifikati va .env.
#   ./init.sh <hub'ning LAN IP'si yoki DNS nomi>
# CA maxfiy kaliti hub sirlaridan tashqarida turadi: ${NETSCHOOL_CA_DIR:-~/.netschool}/hub-ca.key. Uni oflayn
# zaxiralang: hub IP'si o'zgarsa yangi sertifikat shu kalit bilan chiqariladi, aks holda har kompyuterga yangi CA kerak.
set -eu
host=${1:?usage: ./init.sh <hub IP or DNS name>}
cd "$(dirname "$0")"
if [ -e .env ] || [ -e secrets/api_tls_cert ]; then
  echo "init.sh: hub allaqachon sozlangan (.env yoki secrets/api_tls_cert bor), hech narsa o'zgartirilmadi" >&2
  exit 1
fi
case $host in
  # LiveKit (ekran uzatish) IP talab qiladi: DNS nomida media overlay qo'shilmaydi.
  *[!0-9.]*) san="DNS:$host" node_ip='' media='' ;;
  *) san="IP:$host" node_ip=$host media=:compose.media.yaml ;;
esac

umask 077
mkdir -p secrets
chmod 700 secrets
for s in postgres_superuser_password netschool_db_password meshcentral_db_password; do
  openssl rand -hex 32 | tr -d '\n' > "secrets/$s" # hex: DB URL'da kodlash talab qilmaydi
done
printf 'postgres://netschool:%s@postgres:5432/netschool' "$(cat secrets/netschool_db_password)" > secrets/netschool_database_url
# MeshCentral passwordRequirements (min 16, har sinfdan 1) uchun `-Aa1` qo'shimchasi.
printf '%s-Aa1' "$(openssl rand -hex 24)" > secrets/meshcentral_service_password

ca=${NETSCHOOL_CA_DIR:-$HOME/.netschool}
mkdir -p "$ca"
if [ ! -e "$ca/hub-ca.key" ]; then
  openssl req -x509 -newkey rsa:3072 -nodes -days 3650 -subj "/CN=NetSchool hub CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -keyout "$ca/hub-ca.key" -out "$ca/hub-ca.pem" 2>/dev/null
fi
# 825 kun — Apple qabul qiladigan eng uzun muddat; muddat tugashidan oldin shu CA bilan qayta chiqariladi.
openssl req -newkey rsa:2048 -nodes -subj "/CN=$host" -keyout secrets/api_tls_key -out secrets/api_tls.csr 2>/dev/null
printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\n' "$san" > secrets/leaf.ext
openssl x509 -req -in secrets/api_tls.csr -CA "$ca/hub-ca.pem" -CAkey "$ca/hub-ca.key" \
  -set_serial "0x$(openssl rand -hex 16)" -days 825 -extfile secrets/leaf.ext -out secrets/api_tls_cert 2>/dev/null
rm secrets/api_tls.csr secrets/leaf.ext
openssl verify -CAfile "$ca/hub-ca.pem" secrets/api_tls_cert > /dev/null
# O'quvchi kompyuterlari ishonadigan ochiq CA (maxfiy kalit emas).
cp "$ca/hub-ca.pem" secrets/hub-ca.pem
# Konteyner ichidagi postgres/node userlari o'qishi uchun 644; host'da himoya — papka 700.
chmod 644 secrets/*

cat > .env <<EOF
PUBLIC_ORIGIN=https://$host
GATEWAY_PUBLIC_ORIGIN=https://$host:8444
MESH_AGENT_HOST=$host
# O'qituvchi ekranini uzatish: LiveKit IP manzil talab qiladi (DNS nomi emas).
LIVEKIT_API_KEY=$(openssl rand -hex 16)
LIVEKIT_API_SECRET=$(openssl rand -hex 32)
LIVEKIT_NODE_IP=$node_ip
# Ekran yozuvlari uchun jami joy (50 GiB); hub diskidan kichik bo'lsin.
RECORDINGS_QUOTA_BYTES=53687091200
# NetSchool'ni markazdan yangilash: reliz ochiq kaliti (pnpm release:keygen); bo'sh — o'chiq.
UPDATE_PUBLIC_KEY=${UPDATE_PUBLIC_KEY:-}
# Pilot: LAN'dagi kompyuterlar uchun agent porti va ekran uzatish; docker compose buyruqlari shu fayllarni o'zi oladi.
COMPOSE_FILE=compose.yaml:compose.poc.yaml$media
EOF

echo "Tayyor: secrets/ va .env. Hub CA: secrets/hub-ca.pem (kompyuterlarga), maxfiy kaliti: $ca/hub-ca.key (zaxiralang)."
