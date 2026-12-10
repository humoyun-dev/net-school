#!/bin/sh
# P2e: .deb (ubuntu:24.04) va .rpm (fedora:41) paketlarini Docker konteynerida o'rnatish/yangilash/o'chirish bilan
# tekshiradi. Host'ga hech narsa o'rnatilmaydi. Konteyner arxitekturasi host'niki: paketni shu arch uchun yig'ing
# (`pnpm --filter @netschool/companion pack:linux -- --arch arm64` Apple Silicon'da).
#
# Ikki bosqich: (A) systemd'siz konteyner: postinst xizmatni yoqmasdan, xabar bilan xatosiz tugaydi; (B) soxta
# /run/systemd/system va systemctl: helper `install` yo'li (unit, autostart, setuid sandbox), yangilashda kalit
# saqlanishi va to'liq o'chirishda `uninstall` ishlashi; (C) systemctl yiqilsa o'rnatish xato bilan tugashi.
set -eu

if [ "${1:-}" = "in-container" ]; then
  kind=$2
  export DEBIAN_FRONTEND=noninteractive
  fail() { echo "FAIL: $*" >&2; exit 1; }
  perm() { [ "$(stat -c '%a %U:%G' "$1")" = "$2" ] || fail "$1: $(stat -c '%a %U:%G' "$1") (kerak: $2)"; }
  install_pkg() {
    if [ "$kind" = deb ]; then apt-get install -y /pkgs/netschool_*_"$(dpkg --print-architecture)".deb
    else dnf install -y --setopt=timeout=30 --setopt=retries=5 --setopt=max_parallel_downloads=10 /pkgs/netschool-*."$(uname -m)".rpm; fi
  }
  reinstall_pkg() {
    if [ "$kind" = deb ]; then apt-get install -y --reinstall /pkgs/netschool_*_"$(dpkg --print-architecture)".deb
    else dnf reinstall -y /pkgs/netschool-*."$(uname -m)".rpm; fi
  }
  remove_pkg() {
    if [ "$kind" = deb ]; then apt-get remove -y netschool; else dnf remove -y netschool; fi
  }
  installed() {
    if [ "$kind" = deb ]; then dpkg -s netschool 2>/dev/null | grep -q '^Status: install ok installed'
    else rpm -q netschool >/dev/null 2>&1; fi
  }
  check_files() {
    perm /opt/netschool/helper/netschool-helper "755 root:root"
    perm /opt/netschool/enroll "755 root:root"
    perm /opt/netschool/companion/netschool-companion "755 root:root"
    perm /opt/netschool/companion/chrome-sandbox "4755 root:root"
    [ -f /opt/netschool/companion/resources/app/dist/main.cjs ] || fail "main.cjs yo'q"
    [ -f /opt/netschool/companion/resources/app/dist/enroll.mjs ] || fail "enroll.mjs yo'q"
    [ ! -e /opt/netschool/companion/resources/default_app.asar ] || fail "default_app.asar paketda"
    /opt/netschool/helper/netschool-helper version
  }
  check_enroll() {
    # root bo'lmasa aniq xato (5), root bo'lsa Electron Node sifatida enroll.mjs'ni ishga tushiradi (--help usage chiqaradi).
    # fedora:41 minimal tasvirida su/setpriv yo'q: uid'ni Electron'ning o'zi (Node rejimida) tushiradi.
    code=0
    ELECTRON_RUN_AS_NODE=1 /opt/netschool/companion/netschool-companion -e \
      "process.setgid(65534);process.setuid(65534);process.exit(require('node:child_process').spawnSync('/opt/netschool/enroll',{stdio:'ignore'}).status)" || code=$?
    [ "$code" -eq 5 ] || fail "enroll root'siz $code qaytardi (kerak: 5)"
    out=$(/opt/netschool/enroll --help 2>&1 || true)
    echo "$out" | grep -qi 'usage\|--hub' || fail "enroll.mjs ishlamadi: $out"
  }

  if [ "$kind" = deb ]; then apt-get update -qq; fi

  echo "== A: systemd'siz konteyner"
  install_pkg
  installed || fail "paket o'rnatilgan holatda emas"
  check_files
  check_enroll
  [ ! -e /etc/systemd/system/netschool-helper.service ] || fail "systemd yo'q, lekin unit yozilgan"
  remove_pkg
  [ ! -e /opt/netschool ] || fail "o'chirilgach /opt/netschool qoldi"
  installed && fail "paket hamon o'rnatilgan"

  echo "== B: soxta systemd"
  mkdir -p /run/systemd/system
  printf '#!/bin/sh\n[ -e /tmp/systemctl.fail ] && exit 1\necho "$@" >> /tmp/systemctl.log\n' > /usr/bin/systemctl
  chmod 755 /usr/bin/systemctl
  install_pkg
  installed || fail "paket o'rnatilgan holatda emas (B)"
  check_files
  # Qo'lda qayta o'rnatish (runbook): paket menejeri joylagan papkani helper qayta nusxalamaydi, setuid saqlanadi.
  /opt/netschool/helper/netschool-helper install --companion-dir /opt/netschool/companion
  perm /opt/netschool/companion/chrome-sandbox "4755 root:root"
  grep -q 'ExecStart=/opt/netschool/helper/netschool-helper run' /etc/systemd/system/netschool-helper.service || fail "unit yo'q"
  grep -q 'enable --now netschool-helper.service' /tmp/systemctl.log || fail "xizmat yoqilmadi"
  # Yangilash (prerm/%preun argumenti remove emas): kalit va device.json saqlanadi, xizmat o'chirilmaydi.
  echo key > /var/lib/netschool/helper/helper.key
  echo '{}' > /var/lib/netschool/helper/device.json
  : > /tmp/systemctl.log
  reinstall_pkg
  [ -f /var/lib/netschool/helper/helper.key ] || fail "yangilashda helper.key o'chdi"
  [ -f /var/lib/netschool/helper/device.json ] || fail "yangilashda device.json o'chdi"
  ! grep -q 'disable' /tmp/systemctl.log || fail "yangilashda xizmat o'chirildi"
  check_files
  # To'liq o'chirish: uninstall xizmatni to'xtatadi, fayllar va kalitlar ketadi.
  remove_pkg
  grep -q 'disable --now netschool-helper.service' /tmp/systemctl.log || fail "o'chirishda xizmat to'xtatilmadi"
  [ ! -e /etc/systemd/system/netschool-helper.service ] || fail "unit qoldi"
  [ ! -e /etc/xdg/autostart/netschool-companion.desktop ] || fail "autostart qoldi"
  [ ! -e /var/lib/netschool/helper/helper.key ] || fail "helper.key qoldi"
  [ ! -e /opt/netschool ] || fail "/opt/netschool qoldi"

  echo "== C: systemctl yiqiladi"
  # Helper o'rnatishi yiqilsa xato ko'rinishi shart. deb: o'rnatish nolga teng bo'lmagan kod bilan tugaydi. rpm: %post
  # xatosi rpm'da fatal emas (paket o'rnatilgan, chiqish kodi 0), lekin "scriptlet failed" ogohlantirishi chiqadi;
  # skript `-e`siz ishlagani uchun avval u ham ko'rinmas edi (chmod'dan keyin exit $rc).
  : > /tmp/systemctl.log
  touch /tmp/systemctl.fail
  code=0
  install_pkg > /tmp/fail-install.log 2>&1 || code=$?
  if [ "$kind" = deb ]; then
    [ "$code" -ne 0 ] || { cat /tmp/fail-install.log; fail "systemctl yiqildi, lekin o'rnatish muvaffaqiyatli ko'rindi"; }
  else
    grep -qi 'scriptlet' /tmp/fail-install.log || { cat /tmp/fail-install.log; fail "systemctl yiqildi, lekin %post xatosi ko'rinmadi"; }
  fi
  tail -n 5 /tmp/fail-install.log
  perm /opt/netschool/companion/chrome-sandbox "4755 root:root"
  rm -f /tmp/systemctl.fail
  remove_pkg
  [ ! -e /opt/netschool ] || fail "C: o'chirilgach /opt/netschool qoldi"
  echo "OK: $kind"
  exit 0
fi

out=${1:-$(cd "$(dirname "$0")/../out" && pwd)}
self=$(cd "$(dirname "$0")" && pwd)/verify-linux-packages.sh
# Ikkinchi argument (deb | rpm) faqat bittasini ishga tushiradi.
only=${2:-all}
if [ "$only" != rpm ]; then docker run --rm -v "$out:/pkgs:ro" -v "$self:/verify.sh:ro" ubuntu:24.04 sh /verify.sh in-container deb; fi
if [ "$only" != deb ]; then docker run --rm -v "$out:/pkgs:ro" -v "$self:/verify.sh:ro" fedora:41 sh /verify.sh in-container rpm; fi
