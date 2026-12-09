#!/bin/bash
set -euo pipefail

# Build the frontend
npm run build

# Get AWS account ID
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
BUCKET="curvature-${ACCOUNT_ID}"

# Sync non-hashed root files to S3, preserving precomputed curvature data
aws s3 sync dist/ "s3://${BUCKET}/" \
  --exclude "assets/*" \
  --exclude "data/curvature/*" \
  --cache-control "public, max-age=60, s-maxage=3600" \
  --delete

# Sync content-hashed Vite assets with long-lived immutable cache headers
if [ -d dist/assets ]; then
  aws s3 sync dist/assets/ "s3://${BUCKET}/assets/" \
    --cache-control "public, max-age=31536000, immutable" \
    --delete
fi

# Invalidate index.html on CloudFront (hashed assets and cached tiles stay warm)
DISTRIBUTION_ID=$(aws cloudfront list-distributions \
  --query "DistributionList.Items[?Origins.Items[?starts_with(DomainName, '${BUCKET}.s3.')]].Id | [0]" \
  --output text)

if [ -n "${DISTRIBUTION_ID}" ] && [ "${DISTRIBUTION_ID}" != "None" ]; then
  aws cloudfront create-invalidation --distribution-id "${DISTRIBUTION_ID}" --paths "/index.html"
else
  echo "Error: Could not find CloudFront distribution for bucket ${BUCKET}" >&2
  exit 1
fi

echo "curvature deploy complete!"
