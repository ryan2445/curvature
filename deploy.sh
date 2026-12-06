#!/bin/bash
set -euo pipefail

# Build the frontend
npm run build

# Get AWS account ID
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
BUCKET="curvature-${ACCOUNT_ID}"

# Sync built assets to S3 root, preserving precomputed curvature data
aws s3 sync dist/ "s3://${BUCKET}/" \
  --exclude "data/curvature/*" \
  --delete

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
