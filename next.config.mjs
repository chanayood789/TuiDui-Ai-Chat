/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["pg", "unpdf", "@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
};

export default nextConfig;
