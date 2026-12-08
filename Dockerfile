FROM nginx:alpine
COPY index.html /usr/share/nginx/html/
COPY js/ /usr/share/nginx/html/js/
COPY vendor/ /usr/share/nginx/html/vendor/
# nginx defaults .js to application/javascript; ES modules need a JS MIME type.
RUN printf 'types { text/javascript js; }\n' > /etc/nginx/conf.d/mime-js.conf
