import multer from 'multer';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 5, fieldSize: 20000 }
}).single('image');

export function messageImageUpload(req, res, next) {
  upload(req, res, error => {
    if (!error) return next();
    return res.status(422).json({ error: error.code === 'LIMIT_FILE_SIZE'
      ? 'Choose an image no larger than 3 MB.' : 'Choose one image to attach and try again.' });
  });
}
