const axios = require('axios');
const {
  generateShortLivedToken,
  createVectorFileDeleter,
  createVectorFileUploader,
  reserveEmbeddingBudget,
} = require('@librechat/api');
const db = require('~/models');

const deleteVectors = (req, file) =>
  createVectorFileDeleter({
    baseUrl: process.env.RAG_API_URL,
    httpClient: axios,
    generateToken: generateShortLivedToken,
    ownershipTrackingStart: req.config?.fileConfig?.vectorOwnershipTrackingStart,
    namespaceConcurrency: req.config?.fileConfig?.vectorDeletionConcurrency,
  })(req, file);

const uploadVectors = async (params) => {
  await reserveEmbeddingBudget({ ...params, reserveEmbeddingBytes: db.reserveEmbeddingBytes });
  return createVectorFileUploader({
    baseUrl: process.env.RAG_API_URL,
    httpClient: axios,
    generateToken: generateShortLivedToken,
  })(params);
};

module.exports = {
  deleteVectors,
  uploadVectors,
};
