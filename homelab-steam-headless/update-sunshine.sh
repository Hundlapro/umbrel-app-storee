# Updates the Sunshine package bundled in josh5/steam-headless:debian-1.0.3
# (v2026.516.143833) to a fixed newer release. Mounted into
# /etc/cont-init.d, where the image's entrypoint *sources* every script, so
# this must never exit or fail the start: on any problem it keeps the old
# version and carries on.
#
# Why: v2026.914.233613 fixes GHSA-fp6g-27w5-489j (local privilege escalation
# through Sunshine's Linux capabilities).

sh_update_sunshine() {
    local version="2026.914.233613"
    local deb_name="sunshine_${version}-1+debiantrixie_amd64.deb"
    local url="https://github.com/LizardByte/Sunshine/releases/download/v${version}/${deb_name}"
    local sha256="a86f858cbae57f60ecebd445402ee0295c1c057b857bd45d44c2ea2d255cbbfb"
    local cache_dir="/var/cache/sunshine-update"
    local deb="${cache_dir}/${deb_name}"
    local installed

    echo "**** Update Sunshine to v${version} ****"

    installed="$(dpkg-query -W -f='${Version}' sunshine 2>/dev/null || true)"
    case "${installed}" in
        "${version}"*)
            echo "  - Sunshine ${installed} is already installed"
            return 0
            ;;
    esac
    echo "  - Installed: ${installed:-none}"

    mkdir -p "${cache_dir}"
    if ! echo "${sha256}  ${deb}" | sha256sum -c --status 2>/dev/null; then
        echo "  - Downloading ${deb_name}"
        rm -f "${deb}.part"
        if ! wget -q -O "${deb}.part" "${url}"; then
            echo "  - Download failed; keeping Sunshine ${installed}"
            rm -f "${deb}.part"
            return 0
        fi
        if ! echo "${sha256}  ${deb}.part" | sha256sum -c --status; then
            echo "  - Checksum mismatch; keeping Sunshine ${installed}"
            rm -f "${deb}.part"
            return 0
        fi
        mv -f "${deb}.part" "${deb}"
    fi

    echo "  - Installing ${deb_name}"
    if dpkg -i "${deb}" >/tmp/sunshine-update.log 2>&1; then
        echo "  - Done"
        return 0
    fi
    echo "  - Missing dependencies; fetching them with apt"
    if apt-get update >>/tmp/sunshine-update.log 2>&1 \
        && apt-get install -y -f >>/tmp/sunshine-update.log 2>&1 \
        && dpkg -s sunshine >/dev/null 2>&1; then
        echo "  - Done"
    else
        echo "  - Update failed (see /tmp/sunshine-update.log in the container)"
        tail -n 20 /tmp/sunshine-update.log
    fi
    return 0
}

sh_update_sunshine || true
unset -f sh_update_sunshine
echo "DONE"
