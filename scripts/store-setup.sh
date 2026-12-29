#!/bin/bash
# 只用做一次：让这个仓库的 GitHub Actions 能往 Chrome 应用商店提交新版本。不产生任何密钥。
# 在 https://shell.cloud.google.com 里运行：
#   curl -fsSL https://raw.githubusercontent.com/z3roll/refract/main/scripts/store-setup.sh | bash
# 会新建一个 Google Cloud 项目（免费，不用绑卡），里面只有一个服务账号，只有下面这个仓库能用它。
set -euo pipefail
REPO=z3roll/refract
REPO_ID=1506992924 # 仓库改名、被别人占用旧名字时，编号对不上就不认

{ # 整段读完再执行，免得经管道运行时中间的命令把后面的内容吃掉
# 中途断了可以再运行一次，会接着用已经建好的
PROJECT=$(gcloud projects list --filter='labels.app=refract-store' --format='value(projectId)' --limit=1)
if [ -z "$PROJECT" ]; then
  PROJECT=refract-store-$(od -An -N4 -tx4 /dev/urandom | tr -d ' ')
  gcloud projects create "$PROJECT" --name='Refract store' --labels=app=refract-store
fi
g() { gcloud "$@" --project="$PROJECT" --quiet; }
have() { g "$@" > /dev/null 2>&1; }
ACCOUNT=publisher@$PROJECT.iam.gserviceaccount.com
IN='--location=global --workload-identity-pool=github'

echo "打开需要的接口……"
g services enable chromewebstore.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com
have iam service-accounts describe "$ACCOUNT" || g iam service-accounts create publisher --display-name='Refract publisher'
have iam workload-identity-pools describe github --location=global || g iam workload-identity-pools create github --location=global --display-name='GitHub Actions'
# shellcheck disable=SC2086
have iam workload-identity-pools providers describe refract $IN || g iam workload-identity-pools providers create-oidc refract $IN \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping=google.subject=assertion.sub,attribute.repository=assertion.repository \
  --attribute-condition="assertion.repository == '$REPO' && assertion.repository_id == '$REPO_ID'"
POOL=$(g iam workload-identity-pools describe github --location=global --format='value(name)')
for _ in 1 2 3 4 5 6; do # 刚建好的服务账号要等一会儿才认得
  g iam service-accounts add-iam-policy-binding "$ACCOUNT" --role=roles/iam.workloadIdentityUser \
    --member="principalSet://iam.googleapis.com/$POOL/attribute.repository/$REPO" > /dev/null && ok=1 && break
  sleep 10
done
[ "${ok:-}" = 1 ] || { echo "授权没有成功，过几分钟再运行一次"; exit 1; }

cat <<END

好了。下面两行都不是密码：
  STORE_ACCOUNT   $ACCOUNT
  STORE_PROVIDER  $POOL/providers/refract

接着到 Chrome 商店开发者后台的 Account 页，把 STORE_ACCOUNT 那个邮箱加为服务账号。
END
exit
} < /dev/null
