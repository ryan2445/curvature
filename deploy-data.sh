#!/bin/bash
set -euo pipefail

# Get AWS account ID
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
BUCKET="curvature-${ACCOUNT_ID}"

# Sync versioned curvature tiles with long-lived immutable cache headers
aws s3 sync public/data/curvature/tiles/ "s3://${BUCKET}/data/curvature/tiles/" \
  --cache-control "public, max-age=31536000, immutable" \
  --delete

# Upload manifest with short cache so clients pick up new tile versions promptly
aws s3 cp public/data/curvature/manifest.json "s3://${BUCKET}/data/curvature/manifest.json" \
  --cache-control "public, max-age=300" \
  --content-type "application/json"

# Invalidate manifest.json on CloudFront
DISTRIBUTION_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Origins.Items[?starts_with(DomainName, '${BUCKET}.s3.')]].Id | [0]" \
  --output text)

if [ -n "${DISTRIBUTION_ID}" ] && [ "${DISTRIBUTION_ID}" != "None" ]; then
  aws cloudfront create-invalidation --distribution-id "${DISTRIBUTION_ID}" --paths "/data/curvature/manifest.json"
else
  echo "Error: Could not find CloudFront distribution for bucket ${BUCKET}" >&2
  exit 1
fi

echo "curvature data deploy complete!"
